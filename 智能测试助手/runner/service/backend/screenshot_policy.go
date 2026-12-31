package main

import (
  "bufio"
  "bytes"
  "encoding/json"
  "os"
  "path/filepath"
  "regexp"
)

func screenshotPolicy(value string) string {
  if value == "failure" { return value }
  return "all"
}
var policyImageTag = regexp.MustCompile("<script type=\"midscene-image\" data-id=\"([a-zA-Z0-9_-]{1,96})\">([^<]*)</script>")

// Index first, then retain only images referenced by failed nodes. No report
// dump, hidden success image or model payload remains in the reduced report.
func pruneReplayImages(dir string, replay *replayData) error {
  keep := map[string]bool{}
  for i := range replay.Frames {
    frame := &replay.Frames[i]
    if frame.Status == "failed" && frame.Image != "" { keep[frame.Image] = true } else { frame.Image = "" }
  }
  data, err := json.Marshal(replay)
  if err != nil { return err }
  if err = writeAtomic(filepath.Join(dir,"timeline.json"),data); err != nil { return err }
  path := filepath.Join(dir,"midscene.html")
  in, err := os.Open(path)
  if os.IsNotExist(err) { return nil }
  if err != nil { return err }
  defer in.Close()
  var out bytes.Buffer
  out.WriteString("<!doctype html>\n<meta charset=\"utf-8\">\n")
  scan := bufio.NewScanner(in)
  scan.Buffer(make([]byte,64<<10),64<<20)
  for scan.Scan() {
    for _, match := range policyImageTag.FindAllSubmatch(scan.Bytes(),-1) {
      if keep[string(match[1])] { out.Write(match[0]); out.WriteByte('\n') }
    }
  }
  if err = scan.Err(); err != nil { return err }
  // Close before replacement for Windows.
  if err = in.Close(); err != nil { return err }
  return writeAtomic(path,out.Bytes())
}
