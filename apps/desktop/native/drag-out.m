// Lets files leave the window with a drag the page started. Chromium puts at most one file on such a drag, and only
// as a promise. Other apps get the files; the windows of this app keep reading what the page put on the drag, so a
// drop inside the app stays what it was.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <stdbool.h>
#include <stdint.h>

// The Node-API calls this module makes, declared here so it builds with clang alone. Node-API is ABI-stable, and
// Electron's main process provides the symbols at load time.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);

static const napi_status NAPI_OK = 0;

extern napi_status napi_get_cb_info(napi_env env, napi_callback_info info, size_t *argc, napi_value *argv, napi_value *self, void **data);
extern napi_status napi_get_value_int64(napi_env env, napi_value value, int64_t *result);
extern napi_status napi_get_value_string_utf8(napi_env env, napi_value value, char *text, size_t size, size_t *length);
extern napi_status napi_get_array_length(napi_env env, napi_value array, uint32_t *length);
extern napi_status napi_get_element(napi_env env, napi_value array, uint32_t index, napi_value *result);
extern napi_status napi_create_function(napi_env env, const char *name, size_t length, napi_callback callback, void *data, napi_value *result);
extern napi_status napi_set_named_property(napi_env env, napi_value object, const char *name, napi_value value);

typedef NSDraggingSession *(*BeginDrag)(NSView *, SEL, NSArray<NSDraggingItem *> *, NSEvent *, id<NSDraggingSource>);
typedef NSDragOperation (*OperationMask)(id, SEL, NSDraggingSession *, NSDraggingContext);
typedef NSDragOperation (*DragOver)(id, SEL, id<NSDraggingInfo>);
typedef BOOL (*Drop)(id, SEL, id<NSDraggingInfo>);

// The page offers its files from `dragstart` and the drag follows at once, so an offer this old belongs to a drag
// that never came.
static const NSTimeInterval OFFER_SECONDS = 2;

// Chromium marks a drag a page started, and every app built on Chromium then ignores the files on it, since a page
// could name any path. The main process checked these, so the mark stays off what another app reads.
static NSPasteboardType const STARTED_BY_PAGE = @"org.chromium.chromium-renderer-initiated-drag";

static NSArray<NSURL *> *offeredFiles = nil;
static NSInteger offeredWindow = 0;
static NSTimeInterval offeredAt = 0;
static bool draggingFiles = false;
static NSPasteboard *pageBoard = nil;
static BeginDrag beginDrag = NULL;
static OperationMask operationMask = NULL;
static DragOver draggingEntered = NULL;
static DragOver draggingUpdated = NULL;
static Drop prepareForDrop = NULL;
static Drop performDrop = NULL;

// What the page put on the drag, with a file in front of it.
@interface RuimteFileDragWriter : NSObject <NSPasteboardWriting>
- (instancetype)initWithFile:(NSURL *)file writer:(id<NSPasteboardWriting>)writer;
@end

@implementation RuimteFileDragWriter {
    NSURL *_file;
    id<NSPasteboardWriting> _writer;
}

- (instancetype)initWithFile:(NSURL *)file writer:(id<NSPasteboardWriting>)writer {
    if ((self = [super init])) {
        _file = file;
        _writer = writer;
    }

    return self;
}

- (NSArray<NSPasteboardType> *)writableTypesForPasteboard:(NSPasteboard *)pasteboard {
    NSMutableArray<NSPasteboardType> *types = [NSMutableArray arrayWithObject:NSPasteboardTypeFileURL];

    for (NSPasteboardType type in [_writer writableTypesForPasteboard:pasteboard]) {
        if (![type isEqualToString:STARTED_BY_PAGE]) {
            [types addObject:type];
        }
    }

    return types;
}

- (NSPasteboardWritingOptions)writingOptionsForType:(NSPasteboardType)type pasteboard:(NSPasteboard *)pasteboard {
    if ([type isEqualToString:NSPasteboardTypeFileURL] || ![_writer respondsToSelector:_cmd]) {
        return 0;
    }

    return [_writer writingOptionsForType:type pasteboard:pasteboard];
}

- (id)pasteboardPropertyListForType:(NSPasteboardType)type {
    return [type isEqualToString:NSPasteboardTypeFileURL] ? [_file pasteboardPropertyListForType:type] : [_writer pasteboardPropertyListForType:type];
}

@end

// A drag as this app's own windows read it: with what the page put on it, and without the files.
@interface RuimtePageDrag : NSProxy
- (instancetype)initWithDrag:(id<NSDraggingInfo>)drag;
@end

@implementation RuimtePageDrag {
    NSObject<NSDraggingInfo> *_drag;
}

- (instancetype)initWithDrag:(id<NSDraggingInfo>)drag {
    _drag = (NSObject<NSDraggingInfo> *)drag;

    return self;
}

- (NSPasteboard *)draggingPasteboard {
    return pageBoard;
}

- (NSMethodSignature *)methodSignatureForSelector:(SEL)selector {
    return [_drag methodSignatureForSelector:selector];
}

- (void)forwardInvocation:(NSInvocation *)invocation {
    [invocation invokeWithTarget:_drag];
}

- (BOOL)respondsToSelector:(SEL)selector {
    return [_drag respondsToSelector:selector];
}

@end

// A drag from another app has no source here and is passed on as it is.
static id<NSDraggingInfo> asPageDrag(id<NSDraggingInfo> drag) {
    return draggingFiles && drag.draggingSource != nil ? (id<NSDraggingInfo>)[[RuimtePageDrag alloc] initWithDrag:drag] : drag;
}

static NSDragOperation dragEntered(id view, SEL selector, id<NSDraggingInfo> drag) {
    return draggingEntered(view, selector, asPageDrag(drag));
}

static NSDragOperation dragUpdated(id view, SEL selector, id<NSDraggingInfo> drag) {
    return draggingUpdated(view, selector, asPageDrag(drag));
}

static BOOL dropPrepared(id view, SEL selector, id<NSDraggingInfo> drag) {
    return prepareForDrop(view, selector, asPageDrag(drag));
}

static BOOL dropPerformed(id view, SEL selector, id<NSDraggingInfo> drag) {
    return performDrop(view, selector, asPageDrag(drag));
}

// Another app may only copy: the files tree allows a move, which would let Finder take the original away.
static NSDragOperation maskOfDrag(id source, SEL selector, NSDraggingSession *session, NSDraggingContext context) {
    if (draggingFiles && context == NSDraggingContextOutsideApplication) {
        return NSDragOperationCopy;
    }

    return operationMask(source, selector, session, context);
}

// Chromium's view is the source of a drag and the place a drop lands. False when it is not the view this module
// knows, and then no file goes along.
static bool watchView(NSView *view, id<NSDraggingSource> source) {
    static Class watched = Nil;

    if (watched == Nil) {
        Class candidate = [view class];
        Method mask = class_getInstanceMethod(candidate, @selector(draggingSession:sourceOperationMaskForDraggingContext:));
        Method entered = class_getInstanceMethod(candidate, @selector(draggingEntered:));
        Method updated = class_getInstanceMethod(candidate, @selector(draggingUpdated:));
        Method prepare = class_getInstanceMethod(candidate, @selector(prepareForDragOperation:));
        Method perform = class_getInstanceMethod(candidate, @selector(performDragOperation:));

        if ((id)source != view || mask == NULL || entered == NULL || updated == NULL || prepare == NULL || perform == NULL) {
            return false;
        }

        watched = candidate;
        operationMask = (OperationMask)method_setImplementation(mask, (IMP)maskOfDrag);
        draggingEntered = (DragOver)method_setImplementation(entered, (IMP)dragEntered);
        draggingUpdated = (DragOver)method_setImplementation(updated, (IMP)dragUpdated);
        prepareForDrop = (Drop)method_setImplementation(prepare, (IMP)dropPrepared);
        performDrop = (Drop)method_setImplementation(perform, (IMP)dropPerformed);
    }

    return (id)source == view && [view isKindOfClass:watched];
}

// What the page put on the drag, on a pasteboard of its own that no other app reads.
static bool keepPageBoard(NSDraggingItem *page) {
    [pageBoard releaseGlobally];
    pageBoard = [NSPasteboard pasteboardWithUniqueName];

    return [pageBoard writeObjects:@[page.item]];
}

static NSArray<NSDraggingItem *> *itemsWithFiles(NSDraggingItem *page, NSArray<NSURL *> *files) {
    NSMutableArray<NSDraggingItem *> *items = [NSMutableArray array];

    for (NSURL *file in files) {
        bool first = items.count == 0;
        id<NSPasteboardWriting> writer = first ? [[RuimteFileDragWriter alloc] initWithFile:file writer:page.item] : file;
        NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:writer];
        item.draggingFrame = page.draggingFrame;

        // The page drew one image for the whole selection.
        if (first) {
            item.imageComponentsProvider = ^{
                return page.imageComponents;
            };
        }

        [items addObject:item];
    }

    return items;
}

static NSDraggingSession *beginDragWithFiles(NSView *view, SEL selector, NSArray<NSDraggingItem *> *items, NSEvent *event, id<NSDraggingSource> source) {
    NSArray<NSURL *> *files = offeredFiles;
    bool offered = files.count > 0 && offeredWindow == view.window.windowNumber && NSProcessInfo.processInfo.systemUptime - offeredAt < OFFER_SECONDS;
    offeredFiles = nil;
    draggingFiles = offered && items.count == 1 && watchView(view, source) && keepPageBoard(items[0]);

    return beginDrag(view, selector, draggingFiles ? itemsWithFiles(items[0], files) : items, event, source);
}

static NSURL *fileOf(napi_env env, napi_value value) {
    size_t length = 0;

    if (napi_get_value_string_utf8(env, value, NULL, 0, &length) != NAPI_OK || length == 0) {
        return nil;
    }

    NSMutableData *text = [NSMutableData dataWithLength:length + 1];
    napi_get_value_string_utf8(env, value, text.mutableBytes, text.length, &length);

    return [NSURL fileURLWithFileSystemRepresentation:text.bytes isDirectory:NO relativeToURL:nil];
}

// `offer(windowNumber, paths)`: the files that go along with the drag this window starts next.
static napi_value offer(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    int64_t windowNumber = 0;
    uint32_t count = 0;

    offeredFiles = nil;

    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != NAPI_OK || argc < 2) {
        return NULL;
    }

    if (napi_get_value_int64(env, argv[0], &windowNumber) != NAPI_OK || napi_get_array_length(env, argv[1], &count) != NAPI_OK) {
        return NULL;
    }

    NSMutableArray<NSURL *> *files = [NSMutableArray array];

    for (uint32_t i = 0; i < count; i++) {
        napi_value path = NULL;
        NSURL *file = napi_get_element(env, argv[1], i, &path) == NAPI_OK ? fileOf(env, path) : nil;

        if (file != nil) {
            [files addObject:file];
        }
    }

    offeredFiles = files;
    offeredWindow = windowNumber;
    offeredAt = NSProcessInfo.processInfo.systemUptime;

    return NULL;
}

__attribute__((visibility("default"))) int32_t node_api_module_get_api_version_v1(void) {
    return 8;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
    Method begin = class_getInstanceMethod([NSView class], @selector(beginDraggingSessionWithItems:event:source:));
    beginDrag = (BeginDrag)method_setImplementation(begin, (IMP)beginDragWithFiles);

    napi_value function = NULL;
    napi_create_function(env, "offer", SIZE_MAX, offer, NULL, &function);
    napi_set_named_property(env, exports, "offer", function);

    return exports;
}
