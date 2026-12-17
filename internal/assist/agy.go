package assist

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Antigravity has no option that turns its own tools off for a run. An agent it is given in a file can leave them
// all out: the model isn't offered them, and a call to one is answered as unknown. It can leave out the MCP servers
// in the user's settings too. Permission rules for the run refuse the same things once more.

const (
	Claude      = "claude"
	Antigravity = "antigravity"
)

// Names are what the user calls the agents, and Programs what they run.
var (
	Names    = map[string]string{Claude: "Claude Code", Antigravity: "Antigravity"}
	Programs = map[string]string{Claude: "claude", Antigravity: "agy"}
)

const agyRules = `{"toolPermission":"request-review","permissions":{"allow":["mcp(relay/*)"],"deny":["command(*)","read_file(*)","write_file(*)","read_url(*)","execute_url(*)"]}}`

// agyOldest is the version this was checked with. One that didn't know an entry of the file might ignore it.
var agyOldest = [3]int{1, 5, 32}

// AgyKnows tells whether the version a program says it has can be held to Relay's tools.
func AgyKnows(version string) bool {
	parts := strings.SplitN(strings.TrimSpace(version), ".", 3)
	if len(parts) != 3 {
		return false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil {
			return false
		}
		if n != agyOldest[i] {
			return n > agyOldest[i]
		}
	}
	return true
}

// agent writes the file that says what the assistant is and has, for one run, and returns its name. It holds the
// secret for Relay's tools, so only the user can read it.
func (a *Assistant) agent(key string) (name, path string, err error) {
	name = "relay-" + key[:12]
	dir := filepath.Join(a.Dir, ".agents", "agents")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", "", err
	}
	eager := map[string]any{}
	for _, t := range tools {
		eager[t.name] = map[string]bool{"eager": true} // offered by name, not through a tool that reads files
	}
	servers, err := json.Marshal([]any{map[string]any{"name": "relay", "url": a.URL, "timeoutSeconds": 86400, // approving takes as long as it takes
		"headers": map[string]string{"Authorization": "Bearer " + key}, "tools": eager}})
	if err != nil {
		return "", "", err
	}
	path = filepath.Join(dir, name+".md")
	// JSON is YAML.
	text := fmt.Sprintf("---\nname: %s\ndescription: The assistant in Relay's sidebar\nexcludeDefaultComponents: true\ninheritMcp: false\nsubagent: false\ntools: []\nmcpServers: %s\n---\n%s\n", name, servers, about)
	return name, path, os.WriteFile(path, []byte(text), 0o600)
}

func agyArgs(m Message, agent string) []string {
	a := []string{"--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--agent", agent, "--settings", agyRules}
	if m.Model != "" {
		a = append(a, "--model", m.Model)
	}
	if m.Resume {
		a = append(a, "--conversation", m.Session)
	}
	return append(a, "--print=") // what to say comes on its input, where other programs can't read it
}

func agySays(text string) string {
	line, _ := json.Marshal(map[string]any{"event": "user", "message": map[string]string{"content": text}})
	return string(line) + "\n"
}
