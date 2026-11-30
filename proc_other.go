//go:build !windows

package main

import "os/exec"

func configureCmdPlatform(_ *exec.Cmd) {}
