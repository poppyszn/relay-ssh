package config

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

// reservedNames are the subcommands. A profile may not take one of these,
// because `relay-ssh <name>` dispatches on the same argument position: a profile
// called "backup" would be unreachable, and would shadow the backup command.
var reservedNames = map[string]bool{
	"ls": true, "add": true, "edit": true, "rm": true, "cp": true,
	"import": true, "backup": true, "restore": true, "doctor": true,
	"sync": true, "version": true, "help": true,
}

// validNameChar allows letters, digits, '.', '_' and '-'.
//
// This is stricter than ssh itself requires, on purpose. ssh treats '*', '?'
// and '!' as pattern metacharacters, so a profile named "web*" would generate a
// Host block silently matching hosts the user never configured -- including,
// potentially, every host they have. '#' would start a comment mid-line. A
// space would split the alias in two. Rejecting the whole class is safer than
// enumerating the dangerous ones.
func validNameChar(r rune) bool {
	switch {
	case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		return true
	case r == '.', r == '_', r == '-':
		return true
	}
	return false
}

// ValidateName checks a profile name in isolation: non-empty, not a reserved
// subcommand, and made only of characters ssh's config format treats literally
// (see validNameChar). Exported so callers can validate a name field-by-field
// -- e.g. the `add` command, which re-prompts on the spot instead of
// collecting every field and only discovering a bad one at save time.
func ValidateName(name string) error {
	if name == "" {
		return fmt.Errorf("name is required")
	}
	if reservedNames[name] {
		return fmt.Errorf("name %q is reserved for the relay-ssh subcommand of the same name", name)
	}
	for _, r := range name {
		if !validNameChar(r) {
			return fmt.Errorf("name contains %q; only letters, digits, '.', '_' and '-' are allowed", string(r))
		}
	}
	return nil
}

// ValidatePort checks a port falls within the valid TCP range. Exported for
// the same field-by-field reason as ValidateName.
func ValidatePort(port int) error {
	if port < 1 || port > 65535 {
		return fmt.Errorf("port must be between 1 and 65535, got %d", port)
	}
	return nil
}

// ValidateFolder checks a folder path has no leading or trailing slash and no
// empty segment ("a//b"). The empty string means "no folder" and is allowed.
// Exported for the same field-by-field reason as ValidateName.
func ValidateFolder(folder string) error {
	if strings.HasPrefix(folder, "/") || strings.HasSuffix(folder, "/") {
		return fmt.Errorf("folder %q must not begin or end with '/'", folder)
	}
	if strings.Contains(folder, "//") {
		return fmt.Errorf("folder %q must not contain an empty segment", folder)
	}
	for _, r := range folder {
		if unicode.IsControl(r) || strings.ContainsRune(`*?!#"`, r) {
			return fmt.Errorf("folder %q contains disallowed character %q", folder, r)
		}
	}
	return nil
}

// checkValue rejects a value that could add a line or an option once it is written into the
// generated ssh config (a line break or other control character; with spaces=false also a space).
func checkValue(field, v string, spaces bool) error {
	for _, r := range v {
		if unicode.IsControl(r) || (!spaces && unicode.IsSpace(r)) {
			return fmt.Errorf("%s must not contain whitespace or control characters", field)
		}
	}
	return nil
}

// Validate checks a single profile in isolation. Cross-profile rules -- unique
// names, jump targets resolving, jump chains terminating -- live on Store.
func (p Profile) Validate() error {
	if err := ValidateName(p.Name); err != nil {
		return err
	}
	switch p.Protocol {
	case "", ProtocolSSH, ProtocolRDP:
		if p.Instance != "" || p.Region != "" || p.AWSProfile != "" || p.Command != "" {
			return fmt.Errorf("profile %q: instance, region, aws_profile and command belong to the ssm and command protocols", p.Name)
		}
	case ProtocolSSM, ProtocolCommand:
		return p.validateTool()
	default:
		return fmt.Errorf("profile %q: unknown protocol %q (want \"ssh\", \"ssm\", \"command\" or \"rdp\")", p.Name, p.Protocol)
	}
	if p.Host == "" {
		return fmt.Errorf("profile %q: host is required", p.Name)
	}
	if p.User == "" {
		return fmt.Errorf("profile %q: user is required", p.Name)
	}
	if err := errors.Join(checkValue("host", p.Host, false), checkValue("user", p.User, false)); err != nil {
		return fmt.Errorf("profile %q: %w", p.Name, err)
	}
	if strings.HasPrefix(p.Host, "-") {
		return fmt.Errorf("profile %q: host must not start with '-'", p.Name)
	}
	if p.IsRDP() {
		port := p.Port
		if port == 0 {
			port = 3389
		}
		if err := ValidatePort(port); err != nil {
			return fmt.Errorf("profile %q: %w", p.Name, err)
		}
		if strings.HasPrefix(p.Domain, "-") || checkValue("domain", p.Domain, false) != nil {
			return fmt.Errorf("profile %q: invalid domain %q", p.Name, p.Domain)
		}
		if p.Key != "" || len(p.Tunnels) > 0 || p.ForwardAgent || p.Blocks != "" {
			return fmt.Errorf("profile %q: key, tunnel, forward_agent, and blocks are not supported for rdp", p.Name)
		}
		return ValidateFolder(p.Folder)
	}
	if err := checkValue("key", p.Key, true); err != nil {
		return fmt.Errorf("profile %q: %w", p.Name, err)
	}
	if err := ValidatePort(p.Port); err != nil {
		return fmt.Errorf("profile %q: %w", p.Name, err)
	}
	switch p.Auth {
	case AuthAgent, AuthPassword:
		if p.Key != "" {
			return fmt.Errorf("profile %q: key is set but auth is %q; use auth = \"key\" or clear the key", p.Name, p.Auth)
		}
	case AuthKey:
		if p.Key == "" {
			return fmt.Errorf("profile %q: key is required when auth is %q", p.Name, AuthKey)
		}
	default:
		return fmt.Errorf("profile %q: unknown auth %q (want \"agent\", \"key\" or \"password\")", p.Name, p.Auth)
	}
	if err := ValidateFolder(p.Folder); err != nil {
		return fmt.Errorf("profile %q: %w", p.Name, err)
	}
	if p.Approvals != "" && p.Approvals != "reads" {
		return fmt.Errorf("profile %q: approvals must be \"reads\" or empty, not %q", p.Name, p.Approvals)
	}
	if p.Blocks != "" && p.Blocks != "on" && p.Blocks != "off" {
		return fmt.Errorf("profile %q: blocks must be \"on\", \"off\" or empty, not %q", p.Name, p.Blocks)
	}
	for i, t := range p.Tunnels {
		if err := t.Validate(); err != nil {
			return fmt.Errorf("profile %q, tunnel %d: %w", p.Name, i+1, err)
		}
	}
	return nil
}

var (
	instanceID = regexp.MustCompile(`^(i|mi)-[0-9a-f]{8,32}$`)
	awsRegion  = regexp.MustCompile(`^[a-z][a-z0-9-]+$`)
)

// validateTool checks the two kinds that ssh has no part in.
func (p Profile) validateTool() error {
	fail := func(format string, args ...any) error {
		return fmt.Errorf("profile %q: %s", p.Name, fmt.Sprintf(format, args...))
	}
	if p.Host != "" || p.User != "" || p.Domain != "" || p.Port != 0 || p.Auth != "" || p.Key != "" || p.Jump != "" || p.ForwardAgent || len(p.Tunnels) > 0 {
		return fail("host, user, port, auth, key, jump and tunnels belong to ssh connections")
	}
	if p.Approvals != "" && p.Approvals != "reads" {
		return fail("approvals must be \"reads\" or empty, not %q", p.Approvals)
	}
	if p.Blocks != "" && p.Blocks != "on" && p.Blocks != "off" {
		return fail("blocks must be \"on\", \"off\" or empty, not %q", p.Blocks)
	}
	if err := ValidateFolder(p.Folder); err != nil {
		return fmt.Errorf("profile %q: %w", p.Name, err)
	}
	if p.Protocol == ProtocolCommand {
		if p.Instance != "" || p.Region != "" || p.AWSProfile != "" {
			return fail("instance, region and aws_profile belong to ssm connections")
		}
		if strings.TrimSpace(p.Command) == "" {
			return fail("command is required")
		}
		// Only what nobody could see in the form is refused; the line itself is the user's own.
		for _, r := range p.Command {
			if unicode.IsControl(r) && r != '\n' && r != '\t' {
				return fail("command must not contain control characters")
			}
		}
		return nil
	}
	switch {
	case p.Command != "":
		return fail("command belongs to command connections")
	case p.Instance == "":
		return fail("instance is required")
	case !instanceID.MatchString(p.Instance):
		return fail("%q isn't an instance id, such as i-0a1b2c3d4e5f67890", p.Instance)
	case p.Region != "" && !awsRegion.MatchString(p.Region):
		return fail("%q isn't a region, such as eu-west-1", p.Region)
	case strings.HasPrefix(p.AWSProfile, "-") || checkValue("", p.AWSProfile, true) != nil:
		return fail("%q can't be the name of an AWS profile", p.AWSProfile)
	}
	return nil
}

// Validate checks one forwarding rule.
func (t Tunnel) Validate() error {
	if err := errors.Join(checkValue("listen", t.Listen, false), checkValue("target", t.Target, false)); err != nil {
		return err
	}
	switch t.Type {
	case TunnelLocal, TunnelRemote:
		if t.Listen == "" {
			return fmt.Errorf("listen is required")
		}
		if t.Target == "" {
			return fmt.Errorf("target is required for a %s tunnel", t.Type)
		}
	case TunnelDynamic:
		if t.Listen == "" {
			return fmt.Errorf("listen is required")
		}
		if t.Target != "" {
			return fmt.Errorf("a dynamic tunnel must not set target (it is a SOCKS proxy, not a fixed route)")
		}
	default:
		return fmt.Errorf("unknown tunnel type %q (want \"local\", \"remote\" or \"dynamic\")", t.Type)
	}
	return nil
}

// Validate checks every profile, then the rules that span profiles.
func (s Store) Validate() error {
	if s.Version != Version {
		return fmt.Errorf("unsupported store version %d (this relay-ssh understands version %d)", s.Version, Version)
	}
	for _, f := range s.Folders {
		if f == "" {
			return fmt.Errorf("a folder in the folders list is empty")
		}
		if err := ValidateFolder(f); err != nil {
			return err
		}
	}
	seenName, seenID := map[string]bool{}, map[string]bool{}
	for i := range s.Profiles {
		p := &s.Profiles[i]
		if p.IsRDP() && p.Port == 0 {
			p.Port = 3389
		}
		if err := p.Validate(); err != nil {
			return err
		}
		if k := p.Address(); seenName[k] {
			return fmt.Errorf("duplicate profile name %q in the same folder", k)
		} else {
			seenName[k] = true
		}
		if p.ID != "" {
			if !validID(p.ID) {
				return fmt.Errorf("profile %q: malformed id %q", p.Name, p.ID)
			}
			if seenID[p.ID] {
				return fmt.Errorf("profile %q: duplicate id %q", p.Name, p.ID)
			}
			seenID[p.ID] = true
		}
	}
	for _, p := range s.Profiles {
		if p.Jump != "" {
			target, ok := s.Find(p.Jump)
			if !ok || !target.IsSSH() {
				return fmt.Errorf("profile %q: jump target %q must be a saved ssh profile", p.Name, p.Jump)
			}
		}
	}
	return s.checkJumpCycles()
}

// checkJumpCycles walks each profile's jump chain. Without this, a cycle makes
// ssh recurse until it exhausts file descriptors, with an error that points
// nowhere near the real cause.
func (s Store) checkJumpCycles() error {
	next := func(i int) int {
		if s.Profiles[i].Jump == "" {
			return -1
		}
		return s.index(s.Profiles[i].Jump)
	}
	for i, p := range s.Profiles {
		visited := map[int]bool{i: true}
		for cur := next(i); cur >= 0; cur = next(cur) {
			if visited[cur] {
				return fmt.Errorf("profile %q: jump chain forms a cycle through %q", p.Name, s.Profiles[cur].Name)
			}
			visited[cur] = true
		}
	}
	return nil
}
