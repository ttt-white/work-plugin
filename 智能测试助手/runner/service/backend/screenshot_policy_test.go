package main

import (
    "encoding/json"
    "os"
    "path/filepath"
    "strings"
    "testing"
)

func TestScreenshotPolicyReduction(t *testing.T) {
    for _, policy := range []struct{ input, want string }{{"", "all"}, {"all", "all"}, {"failure", "failure"}} {
        if got := screenshotPolicy(policy.input); got != policy.want { t.Fatal(got) }
    }
    dir := t.TempDir()
    html := "<html>private dump\n<script type=\"midscene-image\" data-id=\"ok\">data:image/png;base64,c3VjY2Vzcw==</script>\n<script type=\"midscene-image\" data-id=\"bad\">data:image/png;base64,ZmFpbHVyZQ==</script>\n</html>"
    if err := os.WriteFile(filepath.Join(dir,"midscene.html"),[]byte(html),0600); err != nil { t.Fatal(err) }
    // A recording remains independent of the screenshot reduction.
    video := filepath.Join(dir,"case-0.webm")
    _ = os.WriteFile(video,[]byte("recording"),0600)
    replay := replayData{Frames: []Frame{{Status:"passed",Image:"ok",Title:"success",Tokens:3},{Status:"failed",Image:"bad",Title:"failure",Tokens:5}}, Scripts:map[int]string{0:"script"}}
    if err := pruneReplayImages(dir,&replay); err != nil { t.Fatal(err) }
    raw, err := os.ReadFile(filepath.Join(dir,"midscene.html")); if err != nil { t.Fatal(err) }
    if strings.Contains(string(raw),"private dump") || strings.Contains(string(raw),"c3VjY2Vzcw==") || !strings.Contains(string(raw),"ZmFpbHVyZQ==") { t.Fatalf("unfiltered report: %s",raw) }
    var saved replayData
    raw, _ = os.ReadFile(filepath.Join(dir,"timeline.json"))
    if err = json.Unmarshal(raw,&saved); err != nil { t.Fatal(err) }
    if saved.Frames[0].Image != "" || saved.Frames[1].Image != "bad" || saved.Frames[0].Tokens != 3 || saved.Scripts[0] != "script" { t.Fatal(saved) }
    if raw, err = os.ReadFile(video); err != nil || string(raw) != "recording" { t.Fatal("screenshot policy changed video",err) }
}
func TestScreenshotPolicyNoReportStillKeepsSteps(t *testing.T) {
    dir := t.TempDir()
    replay := replayData{Frames: []Frame{{Status:"passed",Title:"step",Image:"discard"}}}
    if err := pruneReplayImages(dir,&replay); err != nil { t.Fatal(err) }
    if replay.Frames[0].Image != "" || replay.Frames[0].Title != "step" { t.Fatal(replay) }
}
