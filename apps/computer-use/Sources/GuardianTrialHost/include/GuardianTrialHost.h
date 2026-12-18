#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

NS_SWIFT_UI_ACTOR
@interface GuardianAuthorizationHost : NSObject
+ (BOOL)probe;
- (BOOL)verify:(BOOL)dutch reply:(void (^)(BOOL allowed))reply;
- (void)cancel;
@end

NS_ASSUME_NONNULL_END
