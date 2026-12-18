#import "GuardianTrialHost.h"
#import <Security/AuthorizationPlugin.h>

@interface GuardianAuthorizationHost ()
@property(nonatomic, copy, nullable) void (^reply)(BOOL);
@property(nonatomic) BOOL deactivated;
@end

static OSStatus finish(AuthorizationEngineRef engine, AuthorizationResult result) {
    GuardianAuthorizationHost *host = (__bridge GuardianAuthorizationHost *)(void *)engine;
    void (^reply)(BOOL) = host.reply;
    host.reply = nil;
    if (!reply || host.deactivated) {
        return errAuthorizationDenied;
    }
    reply(result == kAuthorizationResultAllow);
    return errAuthorizationSuccess;
}

static OSStatus didDeactivate(AuthorizationEngineRef engine) {
    GuardianAuthorizationHost *host = (__bridge GuardianAuthorizationHost *)(void *)engine;
    host.deactivated = YES;
    return errAuthorizationSuccess;
}

static const AuthorizationCallbacks callbacks = {
    .version = kAuthorizationCallbacksVersion,
    .SetResult = finish,
    .DidDeactivate = didDeactivate,
};

@implementation GuardianAuthorizationHost {
    AuthorizationPluginRef _plugin;
    const AuthorizationPluginInterface *_interface;
    AuthorizationMechanismRef _mechanism;
}

- (BOOL)prepare:(BOOL)dutch {
    if (_plugin || self.deactivated) {
        return NO;
    }
    NSURL *url = [NSBundle.mainBundle.builtInPlugInsURL URLByAppendingPathComponent:@"RuimteGuardianAuthorization.bundle"];
    NSBundle *bundle = [NSBundle bundleWithURL:url];
    if (![bundle.bundleIdentifier isEqualToString:@"app.ruimte.guardian-authorization.trial"] || ![bundle load]) {
        return NO;
    }
    // A canceled LocalAuthentication reply may still return to the plug-in. Keep its code loaded.
    CFBundleRef loaded = CFBundleGetBundleWithIdentifier(CFSTR("app.ruimte.guardian-authorization.trial"));
    if (!loaded) {
        return NO;
    }
    __typeof__(&AuthorizationPluginCreate) create = CFBundleGetFunctionPointerForName(loaded, CFSTR("AuthorizationPluginCreate"));
    if (!create || create(&callbacks, &_plugin, &_interface) != errAuthorizationSuccess ||
        !_plugin || !_interface || _interface->version != kAuthorizationPluginInterfaceVersion) {
        return NO;
    }
    AuthorizationEngineRef engine = (__bridge void *)self;
    const char *name = dutch ? "verify-trial-nl" : "verify-trial-en";
    return _interface->MechanismCreate(_plugin, engine, name, &_mechanism) == errAuthorizationSuccess && _mechanism;
}

+ (BOOL)probe {
    GuardianAuthorizationHost *host = [GuardianAuthorizationHost new];
    if (![host prepare:NO]) {
        return NO;
    }
    AuthorizationMechanismRef unknown = NULL;
    OSStatus status = host->_interface->MechanismCreate(host->_plugin, (__bridge void *)host, "unknown", &unknown);
    [host cancel];
    return status == errAuthorizationInvalidTag && !unknown && host.deactivated;
}

- (BOOL)verify:(BOOL)dutch reply:(void (^)(BOOL))reply {
    if (![self prepare:dutch]) {
        return NO;
    }
    self.reply = reply;
    return _interface->MechanismInvoke(_mechanism) == errAuthorizationSuccess;
}

- (void)cancel {
    self.reply = nil;
    if (_mechanism) {
        // The bundled mechanism acknowledges deactivation synchronously on the main thread.
        _interface->MechanismDeactivate(_mechanism);
        _interface->MechanismDestroy(_mechanism);
        _mechanism = NULL;
    }
    if (_plugin && _interface) {
        _interface->PluginDestroy(_plugin);
        _plugin = NULL;
    }
}

- (void)dealloc {
    [self cancel];
}
@end
