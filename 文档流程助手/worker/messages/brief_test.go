package messages

import (
	"strings"
	"testing"
)

func TestBotBriefRequiresDescribedSources(t *testing.T) {
	const text = "1. 介绍 https://a.invalid/1\n2. 介绍 https://a.invalid/2\n3. 介绍 https://a.invalid/3\n4. 介绍 https://a.invalid/4\n5. 介绍 https://a.invalid/5\n6. 介绍 https://a.invalid/6\n7. 介绍 https://a.invalid/7\n8. [介绍](https://b.invalid/8)"
	first := botSourceLinks(strings.Split(text, "8. ")[0] + " https://a.invalid/8")
	second := botSourceLinks("https://b.invalid/8")
	if !validBotBrief(text, first, second) {
		t.Fatal("合法的双来源简报未通过")
	}
	for name, body := range map[string]string{
		"unverified":            strings.Replace(text, "b.invalid", "other.invalid", 1),
		"only one source":       strings.Replace(text, "b.invalid", "a.invalid", 1),
		"duplicate":             strings.Replace(text, "a.invalid/1", "a.invalid/2", 1),
		"missing description":   strings.Replace(text, "介绍 ", "", 1),
		"links without entries": strings.ReplaceAll(text, "\n", " "),
		"missing item":          strings.SplitN(text, "\n", 2)[1],
		"extra item":            text + "\n9. 介绍 https://a.invalid/8",
	} {
		if validBotBrief(body, first, second) {
			t.Errorf("unexpectedly accepted %s", name)
		}
	}
}
