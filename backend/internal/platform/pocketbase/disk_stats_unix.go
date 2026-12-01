//go:build !windows

package pocketbase

import "syscall"

// diskStats reads the free and total bytes of the filesystem holding dir.
// Unix implementation via statfs; the Windows twin lives in
// disk_stats_windows.go — syscall.Statfs does not exist on Windows, so the
// call cannot sit in shared code.
func diskStats(dir string) (freeBytes uint64, totalBytes uint64, err error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(dir, &stat); err != nil {
		return 0, 0, err
	}
	return stat.Bavail * uint64(stat.Bsize), stat.Blocks * uint64(stat.Bsize), nil
}
