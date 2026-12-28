#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// A display without a panel, from classes of CoreGraphics that have no header. It exists until `close` or until this
/// process ends, whichever comes first.
@interface VirtualDisplay : NSObject

/// Whether this macOS still has the classes and methods it takes.
@property (class, readonly) BOOL isSupported;

@property (readonly) CGDirectDisplayID displayID;

/// Nil when macOS made no display.
- (nullable instancetype)initWithName:(NSString *)name width:(uint32_t)width height:(uint32_t)height;

- (instancetype)init NS_UNAVAILABLE;

- (void)close;

@end

NS_ASSUME_NONNULL_END
