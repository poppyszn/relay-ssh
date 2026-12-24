package approve

import (
	"net/url"
	"regexp"
	"slices"
	"strings"
)

var (
	masked    = regexp.MustCompile(`'[^']*'|"[^"]*"`)
	hides     = regexp.MustCompile(`(?i)pg_(shadow|authid|user_mapping|read|ls|stat_file)|"\s*\(`)
	describes = regexp.MustCompile(`^\\(d[a-zA-Z]*[+S]*|l\+?|conninfo)(\s+[\w.*]+)?\s*;?$`)
	beyond    = regexp.MustCompile(`(?i)\b(returning|using|limit|offset|fetch|group|having|order|union|intersect|except|window|for|current|join)\b`)
)

// mask blanks what is in quotes, so that the rest can be searched at the same places.
func mask(q string) string {
	return masked.ReplaceAllStringFunc(q, func(s string) string { return s[:1] + strings.Repeat(" ", len(s)-2) + s[:1] })
}

// outer finds a word of a statement that isn't in quotes or parentheses; -1 where there is none.
func outer(q, word string) int {
	m := mask(q)
	for _, at := range regexp.MustCompile(`(?i)\b`+word+`\b`).FindAllStringIndex(m, -1) {
		if strings.Count(m[:at[0]], "(") == strings.Count(m[:at[0]], ")") {
			return at[0]
		}
	}
	return -1
}

// SQL is Check for what is typed at psql's own prompt.
func SQL(text string) Verdict {
	v := Verdict{Why: unknown, Line: text}
	text = strings.TrimSpace(text)
	if describes.MatchString(text) {
		return Verdict{Reads: true, Line: text}
	}
	// psql puts its variables where a colon stands, and a backslash is a command of its own, which can run programs.
	if strings.ContainsAny(text, "\\`$") || strings.Contains(strings.ReplaceAll(mask(text), "::", ""), ":") {
		return v
	}
	all, ok := sqlSplit(text)
	if !ok || slices.ContainsFunc(all, func(q string) bool { return sqlDoes(q).Text != reads }) {
		return v
	}
	if hides.MatchString(text) {
		v.Why = secret
		return v
	}
	if !strings.HasSuffix(text, ";") {
		text += ";"
	}
	return Verdict{Reads: true, Line: text}
}

// SQLEffects is Effects for psql's own prompt.
func SQLEffects(text string) []Effect {
	text = strings.TrimSpace(text)
	if describes.MatchString(text) {
		return one(reads)
	}
	if strings.ContainsAny(text, "\\$") {
		return []Effect{sqlish}
	}
	return sqls("psql", []string{"-c", text}, "")
}

// counting gives the query that counts the rows a DELETE or UPDATE is about; empty where it isn't that simple.
func counting(q string) string {
	if beyond.MatchString(mask(q)) || strings.ContainsAny(q, "\\$:") {
		return ""
	}
	from, where := "", outer(q, "where")
	if where < 0 {
		where = len(q)
	}
	switch m := mask(q); {
	case deletes.MatchString(q):
		from = q[outer(q, "from")+len("from") : where]
	case updates.MatchString(q):
		set := outer(q, "set")
		if set < 0 || set > where || outer(q[set:where], "from") >= 0 || strings.Count(m, "(") != strings.Count(m, ")") {
			return ""
		}
		from = q[len("update"):set]
	default:
		return ""
	}
	count := strings.TrimSpace("SELECT count(*) FROM " + strings.TrimSpace(from) + " " + q[where:])
	if !SQL(count).Reads {
		return ""
	}
	return count
}

// Counter gives the options and the query for a psql of Relay's own that counts what a psql command would change.
// It must be certain to reach the same database, so the command has to name the host, the user and the database.
func Counter(command string) (args []string, count string, ok bool) {
	parts, fine := lines(command)
	if !fine || len(parts) != 1 || len(parts[0].files) > 0 || parts[0].piped || len(parts[0].words) < 2 || strings.ContainsAny(command, "<") {
		return nil, "", false
	}
	words := parts[0].words
	if words[0] != "psql" {
		return nil, "", false
	}
	host, user, base, said := "", "", "", ""
	names := map[string]*string{"-h": &host, "--host": &host, "-U": &user, "--username": &user, "-d": &base, "--dbname": &base, "-c": &said, "--command": &said, "-p": new(string), "--port": new(string)}
	for i := 1; i < len(words); i++ {
		w := words[i]
		long, value, joined := strings.Cut(w, "=")
		to := names[w]
		switch {
		case to != nil && i+1 < len(words):
			i++
			value = words[i]
		case joined && strings.HasPrefix(long, "--") && names[long] != nil:
			to = names[long]
		case !strings.HasPrefix(w, "-") && base == "":
			to, value = &base, w
		default:
			return nil, "", false
		}
		if *to != "" || value == "" || strings.HasPrefix(value, "-") {
			return nil, "", false // given twice, or not a value
		}
		*to = value
		if to != &said {
			if strings.ContainsAny(value, "$*?[~") {
				return nil, "", false
			}
			if to != &base {
				if !joined {
					long = w
				}
				args = append(args, long, value)
			}
		}
	}
	if u, err := url.Parse(base); err == nil && (u.Scheme == "postgres" || u.Scheme == "postgresql") {
		if u.RawQuery != "" || u.Hostname() == "" || strings.Trim(u.Path, "/") == "" || u.User.Username() == "" || host != "" || user != "" {
			return nil, "", false
		}
	} else if host == "" || user == "" || base == "" || strings.ContainsAny(base, "=/:?") {
		return nil, "", false
	}
	all, fine := sqlSplit(said)
	if !fine || len(all) != 1 {
		return nil, "", false
	}
	count = counting(all[0])
	return append(args, "-d", base), count, count != ""
}
