//go:build !darwin

package macosrunner

// ended reports false: elsewhere a group's kill reaches a process being
// started too, and the runner runs on macOS.
func ended(int) bool { return false }
