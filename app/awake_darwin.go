package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework WebKit
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static WKWebView *webIn(NSView *v) {
	if ([v isKindOfClass:[WKWebView class]]) return (WKWebView *)v;
	for (NSView *s in v.subviews) { WKWebView *w = webIn(s); if (w) return w; }
	return nil;
}

static id<NSObject> activity;

static bool stayAwake(void *window) {
	__block bool found = false;
	void (^go)(void) = ^{
		activity = [[NSProcessInfo processInfo] beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Terminals are running"];
		WKWebView *web = webIn(((__bridge NSWindow *)window).contentView);
		found = web != nil;
		if (@available(macOS 14.0, *)) web.configuration.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
	};
	if ([NSThread isMainThread]) go(); else dispatch_sync(dispatch_get_main_queue(), go);
	return found;
}
*/
import "C"

import (
	"log"
	"unsafe"
)

// stayAwake keeps macOS from putting the page to sleep while its window is closed or covered: it takes what the
// programs print, and they would wait for it. The Mac itself may still go to sleep.
func stayAwake(window unsafe.Pointer) {
	if window == nil || !bool(C.stayAwake(window)) {
		log.Print("macOS may pause the page while the window is closed")
	}
}
