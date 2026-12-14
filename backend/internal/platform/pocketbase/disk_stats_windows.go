//go:build windows

package pocketbase

import (
	"syscall"
	"unsafe"
)

// diskStats reads the free and total bytes of the volume holding dir via
// GetDiskFreeSpaceExW. The Unix twin lives in disk_stats_unix.go —
// syscall.Statfs does not exist on Windows, so the call cannot sit in
// shared code.
//
// freeBytesAvailable is the space the caller may actually use (quotas
// respected) — that is the "free" number the admin tab shows; total is the
// size of the whole volume.
func diskStats(dir string) (freeBytes uint64, totalBytes uint64, err error) {
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	proc := kernel32.NewProc("GetDiskFreeSpaceExW")
	path, err := syscall.UTF16PtrFromString(dir)
	if err != nil {
		return 0, 0, err
	}
	var free, total, totalFree uint64
	ret, _, callErr := proc.Call(
		uintptr(unsafe.Pointer(path)),
		uintptr(unsafe.Pointer(&free)),
		uintptr(unsafe.Pointer(&total)),
		uintptr(unsafe.Pointer(&totalFree)),
	)
	if ret == 0 {
		return 0, 0, callErr
	}
	return free, total, nil
}
