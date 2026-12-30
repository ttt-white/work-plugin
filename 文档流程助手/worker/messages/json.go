package messages

import (
	"strings"
)

func workerJSON(text string) []byte {
	text = strings.TrimSpace(text)
	if strings.HasPrefix(text, "```") && strings.HasSuffix(text, "```") {
		_, body, ok := strings.Cut(text, "\n")
		if ok {
			text = strings.TrimSpace(strings.TrimSuffix(body, "```"))
		}
	}
	return []byte(text)
}

// Generate an editable preview. A model response never launches work, selects
// paths, or changes a permission. Users can also define the tasks manually.
