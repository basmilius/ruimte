#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/AuthorizationPlugin.h>

@interface RuimteTrialMechanism : NSObject
@property(nonatomic) AuthorizationEngineRef engine;
@property(nonatomic) const AuthorizationCallbacks *callbacks;
@property(nonatomic) BOOL dutch;
@property(nonatomic) BOOL started;
@property(nonatomic) BOOL inactive;
@property(nonatomic, strong) LAContext *context;
@end

@implementation RuimteTrialMechanism
@end

static OSStatus destroyPlugin(AuthorizationPluginRef plugin) {
    return errAuthorizationSuccess;
}

static OSStatus createMechanism(AuthorizationPluginRef plugin, AuthorizationEngineRef engine,
                                AuthorizationMechanismId name, AuthorizationMechanismRef *output) {
    *output = NULL;
    BOOL dutch = strcmp(name, "verify-trial-nl") == 0;
    if (!dutch && strcmp(name, "verify-trial-en") != 0) {
        return errAuthorizationInvalidTag;
    }
    RuimteTrialMechanism *trial = [RuimteTrialMechanism new];
    trial.engine = engine;
    trial.callbacks = plugin;
    trial.dutch = dutch;
    *output = (__bridge_retained void *)trial;
    return errAuthorizationSuccess;
}

static OSStatus invoke(AuthorizationMechanismRef mechanism) {
    RuimteTrialMechanism *trial = (__bridge RuimteTrialMechanism *)mechanism;
    if (trial.started || trial.inactive) {
        return errAuthorizationDenied;
    }
    trial.started = YES;
    NSString *reason = trial.dutch ? @"Sta één proef met het testveld van Ruimte toe." :
                                      @"Allow one test in the Ruimte sample field.";
    trial.context = [LAContext new];
    __weak RuimteTrialMechanism *pending = trial;
    [trial.context evaluatePolicy:LAPolicyDeviceOwnerAuthentication localizedReason:reason reply:^(BOOL success, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            RuimteTrialMechanism *active = pending;
            if (!active || active.inactive || !active.context) {
                return;
            }
            [active.context invalidate];
            active.context = nil;
            AuthorizationResult result = kAuthorizationResultDeny;
            if (success && !error) {
                result = kAuthorizationResultAllow;
            } else if ([error.domain isEqualToString:LAErrorDomain] && error.code == LAErrorUserCancel) {
                result = kAuthorizationResultUserCanceled;
            }
            active.callbacks->SetResult(active.engine, result);
        });
    }];
    return errAuthorizationSuccess;
}

static OSStatus deactivate(AuthorizationMechanismRef mechanism) {
    RuimteTrialMechanism *trial = (__bridge RuimteTrialMechanism *)mechanism;
    if (trial.inactive) {
        return errAuthorizationDenied;
    }
    trial.inactive = YES;
    [trial.context invalidate];
    trial.context = nil;
    return trial.callbacks->DidDeactivate(trial.engine);
}

static OSStatus destroyMechanism(AuthorizationMechanismRef mechanism) {
    RuimteTrialMechanism *trial = (__bridge_transfer RuimteTrialMechanism *)mechanism;
    [trial.context invalidate];
    return errAuthorizationSuccess;
}

static const AuthorizationPluginInterface interface = {
    .version = kAuthorizationPluginInterfaceVersion,
    .PluginDestroy = destroyPlugin,
    .MechanismCreate = createMechanism,
    .MechanismInvoke = invoke,
    .MechanismDeactivate = deactivate,
    .MechanismDestroy = destroyMechanism,
};

OSStatus AuthorizationPluginCreate(const AuthorizationCallbacks *callbacks, AuthorizationPluginRef *plugin,
                                   const AuthorizationPluginInterface **output) {
    *plugin = NULL;
    *output = NULL;
    // The test mechanism is private to the preview. Never participate in a system authorization.
    NSBundle *host = NSBundle.mainBundle;
    NSURL *bundle = [host.builtInPlugInsURL URLByAppendingPathComponent:@"RuimteGuardianAuthorization.bundle"];
    if (![host.bundleIdentifier isEqualToString:@"app.ruimte.guardian-preview"] ||
        ![[NSBundle bundleForClass:RuimteTrialMechanism.class].bundleURL.path isEqualToString:bundle.path] ||
        !NSThread.isMainThread || callbacks->version < kAuthorizationCallbacksVersion ||
        !callbacks->SetResult || !callbacks->DidDeactivate) {
        return errAuthorizationDenied;
    }
    *plugin = (void *)callbacks;
    *output = &interface;
    return errAuthorizationSuccess;
}
