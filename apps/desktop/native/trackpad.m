// What the trackpad of a Mac does that Electron has no API for: haptic feedback, and the double-tap with two
// fingers (smart zoom) and the force click, which Chromium keeps from the page.
#import <AppKit/AppKit.h>
#import <Quartz/Quartz.h>
#include <stdbool.h>
#include <stdint.h>

// The Node-API calls this module makes, declared here so it builds with clang alone. Node-API is ABI-stable, and
// Electron's main process provides the symbols at load time.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef struct napi_threadsafe_function__ *napi_threadsafe_function;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);
typedef void (*napi_finalize)(napi_env env, void *data, void *hint);
typedef void (*napi_threadsafe_function_call_js)(napi_env env, napi_value callback, void *context, void *data);

static const napi_status NAPI_OK = 0;
static const int NAPI_TSFN_NONBLOCKING = 0;

extern napi_status napi_get_cb_info(napi_env env, napi_callback_info info, size_t *argc, napi_value *argv, napi_value *self, void **data);
extern napi_status napi_get_value_int32(napi_env env, napi_value value, int32_t *result);
extern napi_status napi_get_boolean(napi_env env, bool value, napi_value *result);
extern napi_status napi_get_undefined(napi_env env, napi_value *result);
extern napi_status napi_create_double(napi_env env, double value, napi_value *result);
extern napi_status napi_create_string_utf8(napi_env env, const char *text, size_t length, napi_value *result);
extern napi_status napi_call_function(napi_env env, napi_value self, napi_value function, size_t argc, const napi_value *argv, napi_value *result);
extern napi_status napi_create_function(napi_env env, const char *name, size_t length, napi_callback callback, void *data, napi_value *result);
extern napi_status napi_set_named_property(napi_env env, napi_value object, const char *name, napi_value value);
extern napi_status napi_create_threadsafe_function(napi_env env, napi_value function, napi_value resource, napi_value resourceName, size_t maxQueueSize, size_t threadCount, void *finalizeData, napi_finalize finalize, void *context, napi_threadsafe_function_call_js callJs, napi_threadsafe_function *result);
extern napi_status napi_call_threadsafe_function(napi_threadsafe_function function, void *data, int mode);
extern napi_status napi_unref_threadsafe_function(napi_env env, napi_threadsafe_function function);

typedef struct {
    double windowNumber;
    double x;
    double y;
} Spot;

static id smartZoomMonitor = nil;
static id forceClickMonitor = nil;

static napi_value booleanOf(napi_env env, bool value) {
    napi_value result = NULL;
    napi_get_boolean(env, value, &result);

    return result;
}

// `perform(pattern)`: `pattern` is an `NSHapticFeedbackPattern`. macOS plays it only while a finger rests on a
// trackpad that can, and never when the person turned haptic feedback off.
static napi_value perform(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    int32_t pattern = 0;

    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != NAPI_OK || argc < 1) {
        return booleanOf(env, false);
    }

    if (napi_get_value_int32(env, argv[0], &pattern) != NAPI_OK || pattern < NSHapticFeedbackPatternGeneric || pattern > NSHapticFeedbackPatternLevelChange) {
        return booleanOf(env, false);
    }

    [NSHapticFeedbackManager.defaultPerformer performFeedbackPattern:pattern performanceTime:NSHapticFeedbackPerformanceTimeNow];

    return booleanOf(env, true);
}

static void callReport(napi_env env, napi_value callback, void *context, void *data) {
    Spot *spot = data;

    if (env != NULL && callback != NULL) {
        napi_value argv[3];
        napi_value undefined;
        napi_create_double(env, spot->windowNumber, &argv[0]);
        napi_create_double(env, spot->x, &argv[1]);
        napi_create_double(env, spot->y, &argv[2]);
        napi_get_undefined(env, &undefined);
        napi_call_function(env, undefined, callback, 3, argv, NULL);
    }

    free(spot);
}

// The function a watcher was called with, as `report(windowNumber, x, y)` in points from the top left of the
// window's content, or NULL.
static napi_threadsafe_function reportOf(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];

    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != NAPI_OK || argc < 1) {
        return NULL;
    }

    napi_value name;
    napi_threadsafe_function report = NULL;
    napi_create_string_utf8(env, "trackpad", SIZE_MAX, &name);

    if (napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, callReport, &report) != NAPI_OK) {
        return NULL;
    }

    napi_unref_threadsafe_function(env, report);

    return report;
}

static void reportEvent(napi_threadsafe_function report, NSEvent *event) {
    NSWindow *window = event.window;

    if (window == nil) {
        return;
    }

    Spot *spot = malloc(sizeof(Spot));
    NSPoint at = event.locationInWindow;
    spot->windowNumber = window.windowNumber;
    spot->x = at.x;
    spot->y = NSHeight(window.contentView.frame) - at.y;
    napi_call_threadsafe_function(report, spot, NAPI_TSFN_NONBLOCKING);
}

// `watchSmartZoom(report)` hears each double-tap over a window of the app. The app has one watcher for as long as
// it runs; a second is refused.
static napi_value watchSmartZoom(napi_env env, napi_callback_info info) {
    napi_threadsafe_function report = smartZoomMonitor == nil ? reportOf(env, info) : NULL;

    if (report == NULL) {
        return booleanOf(env, false);
    }

    smartZoomMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskSmartMagnify handler:^NSEvent *(NSEvent *event) {
        reportEvent(report, event);

        return event;
    }];

    return booleanOf(env, true);
}

// `watchForceClick(report)` hears a press the moment it turns into a force click, once per press however often the
// finger eases and pushes on. macOS plays the haptic of the second stage itself. One watcher, as above.
static napi_value watchForceClick(napi_env env, napi_callback_info info) {
    napi_threadsafe_function report = forceClickMonitor == nil ? reportOf(env, info) : NULL;

    if (report == NULL) {
        return booleanOf(env, false);
    }

    __block bool reported = false;

    forceClickMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskPressure | NSEventMaskLeftMouseDown handler:^NSEvent *(NSEvent *event) {
        if (event.type == NSEventTypeLeftMouseDown || event.stage == 0) {
            reported = false;
        } else if (event.stage >= 2 && !reported) {
            reported = true;
            reportEvent(report, event);
        }

        return event;
    }];

    return booleanOf(env, true);
}

// `reloadPreview()` has an open Quick Look ask for its file again. Electron's `previewFile` only brings the panel to
// the front, so one that is open keeps the file it had.
static napi_value reloadPreview(napi_env env, napi_callback_info info) {
    if (![QLPreviewPanel sharedPreviewPanelExists]) {
        return booleanOf(env, false);
    }

    [[QLPreviewPanel sharedPreviewPanel] reloadData];

    return booleanOf(env, true);
}

__attribute__((visibility("default"))) int32_t node_api_module_get_api_version_v1(void) {
    return 8;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
    napi_value function = NULL;
    napi_create_function(env, "perform", SIZE_MAX, perform, NULL, &function);
    napi_set_named_property(env, exports, "perform", function);
    napi_create_function(env, "watchSmartZoom", SIZE_MAX, watchSmartZoom, NULL, &function);
    napi_set_named_property(env, exports, "watchSmartZoom", function);
    napi_create_function(env, "watchForceClick", SIZE_MAX, watchForceClick, NULL, &function);
    napi_set_named_property(env, exports, "watchForceClick", function);
    napi_create_function(env, "reloadPreview", SIZE_MAX, reloadPreview, NULL, &function);
    napi_set_named_property(env, exports, "reloadPreview", function);

    return exports;
}
