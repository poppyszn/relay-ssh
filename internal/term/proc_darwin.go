package term

/*
#include <libproc.h>
*/
import "C"

import (
	"encoding/binary"
	"unsafe"

	"golang.org/x/sys/unix"
)

const getTermios = unix.TIOCGETA

// group lists the processes of one process group.
func group(pgid int) []Proc {
	list, err := unix.SysctlKinfoProcSlice("kern.proc.pgrp", pgid)
	if err != nil {
		return nil
	}
	out := make([]Proc, 0, len(list))
	for _, k := range list {
		if k.Proc.P_stat == 5 { // a zombie, which can't ask for anything
			continue
		}
		p := Proc{PID: int(k.Proc.P_pid), Parent: int(k.Eproc.Ppid)}
		var path [C.PROC_PIDPATHINFO_MAXSIZE]byte
		if n := C.proc_pidpath(C.int(p.PID), unsafe.Pointer(&path[0]), C.uint32_t(len(path))); n > 0 {
			p.Path = string(path[:n])
		}
		p.Args, p.Env = arguments(p.PID)
		out = append(out, p)
	}
	return out
}

// Folder is where a process is now, "" if that can't be read.
func Folder(pid int) string {
	var info C.struct_proc_vnodepathinfo
	if n := C.proc_pidinfo(C.int(pid), C.PROC_PIDVNODEPATHINFO, 0, unsafe.Pointer(&info), C.int(unsafe.Sizeof(info))); n < C.int(unsafe.Sizeof(info)) {
		return ""
	}
	return C.GoString(&info.pvi_cdir.vip_path[0])
}

// arguments reads what a process was started with. It works for the user's own processes only.
func arguments(pid int) (args, env []string) {
	data, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil || len(data) < 4 {
		return nil, nil
	}
	count := int(binary.NativeEndian.Uint32(data))
	data = data[4:]
	next := func() (string, bool) {
		for i, b := range data {
			if b == 0 {
				s := string(data[:i])
				data = data[i+1:]
				return s, true
			}
		}
		return "", false
	}
	if _, ok := next(); !ok { // the path, then padding
		return nil, nil
	}
	for len(data) > 0 && data[0] == 0 {
		data = data[1:]
	}
	for range count {
		s, ok := next()
		if !ok {
			return nil, nil
		}
		args = append(args, s)
	}
	for {
		s, ok := next()
		if !ok || s == "" {
			return args, env
		}
		env = append(env, s)
	}
}
