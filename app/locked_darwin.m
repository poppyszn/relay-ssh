#import <Cocoa/Cocoa.h>

extern void screenLocked(void);

@interface RelayLock : NSObject
@end
@implementation RelayLock
- (void)locked:(NSNotification *)n { screenLocked(); }
@end

// An app that isn't in front would be told only once it is, unless it asks to hear it at once.
void watchLock(void) {
	static RelayLock *watch;
	if (watch) return;
	watch = [RelayLock new];
	[[NSDistributedNotificationCenter defaultCenter] addObserver:watch selector:@selector(locked:) name:@"com.apple.screenIsLocked" object:nil suspensionBehavior:NSNotificationSuspensionBehaviorDeliverImmediately];
}
