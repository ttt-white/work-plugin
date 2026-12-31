//go:build workrunner

// The Work sidecar has no Test window, agent, socket listener or CLI. Its
// only transport is a pair of inherited pipes created by the desktop host.
package main

import (
 "context"
 "fmt"
 "os"
 "path/filepath"
 "os/signal"
 "syscall"
)

const appName = "Work 测试"
func main(){
 if len(os.Args)!=2 || !filepath.IsAbs(os.Args[1]) {os.Exit(2)}
 exe,err:=os.Executable(); if err!=nil {os.Exit(2)}
 ctx,stop:=signal.NotifyContext(context.Background(),os.Interrupt,syscall.SIGTERM);defer stop()
 go func(){<-ctx.Done();_ = os.Stdin.Close()}()
 s:=newWorkServer(runnerRoot(exe),os.Args[1],2)
 if err:=s.serve(ctx,os.Stdin,os.Stdout);err!=nil {fmt.Fprintln(os.Stderr,"Work 测试运行程序已退出");os.Exit(1)}
}

func runnerRoot(exe string) string {
 sibling := filepath.Join(filepath.Dir(exe), "runner")
 if info, err := os.Stat(sibling); err == nil && info.IsDir() { return sibling }
 return filepath.Join(filepath.Dir(filepath.Dir(exe)), "runner")
}
