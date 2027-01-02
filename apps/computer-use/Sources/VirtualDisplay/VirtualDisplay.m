#import "VirtualDisplay.h"

// The methods macOS answers on its own classes, declared here so the compiler passes their arguments right.
@protocol DisplayDescriptor <NSObject>
@property (strong) dispatch_queue_t queue;
@property (copy) NSString *name;
@property uint32_t maxPixelsWide;
@property uint32_t maxPixelsHigh;
@property CGSize sizeInMillimeters;
@property uint32_t vendorID;
@property uint32_t productID;
@property uint32_t serialNum;
@end

@protocol DisplayMode <NSObject>
- (instancetype)initWithWidth:(uint32_t)width height:(uint32_t)height refreshRate:(double)refreshRate;
@end

@protocol DisplaySettings <NSObject>
@property uint32_t hiDPI;
@property (copy) NSArray *modes;
@end

@protocol Display <NSObject>
@property (readonly) CGDirectDisplayID displayID;
- (instancetype)initWithDescriptor:(id)descriptor;
- (BOOL)applySettings:(id)settings;
@end

// The same three on every run, so macOS takes it for the display it knew and keeps no list of new ones.
static const uint32_t kVendor = 0x5255;
static const uint32_t kProduct = 0x4153;
static const uint32_t kSerial = 1;
static const double kRefreshRate = 60;
static const double kPointsPerInch = 110;

static Class descriptorClass(void) { return NSClassFromString(@"CGVirtualDisplayDescriptor"); }
static Class settingsClass(void) { return NSClassFromString(@"CGVirtualDisplaySettings"); }
static Class modeClass(void) { return NSClassFromString(@"CGVirtualDisplayMode"); }
static Class displayClass(void) { return NSClassFromString(@"CGVirtualDisplay"); }

static BOOL answers(Class type, NSArray<NSString *> *selectors) {
    if (type == Nil) {
        return NO;
    }
    for (NSString *selector in selectors) {
        if (![type instancesRespondToSelector:NSSelectorFromString(selector)]) {
            return NO;
        }
    }
    return YES;
}

@implementation VirtualDisplay {
    id<Display> _display;
}

+ (BOOL)isSupported {
    return answers(descriptorClass(), @[@"setQueue:", @"setName:", @"setMaxPixelsWide:", @"setMaxPixelsHigh:", @"setSizeInMillimeters:", @"setVendorID:", @"setProductID:", @"setSerialNum:"])
        && answers(settingsClass(), @[@"setHiDPI:", @"setModes:"])
        && answers(modeClass(), @[@"initWithWidth:height:refreshRate:"])
        && answers(displayClass(), @[@"initWithDescriptor:", @"applySettings:", @"displayID"]);
}

- (nullable instancetype)initWithName:(NSString *)name width:(uint32_t)width height:(uint32_t)height {
    self = [super init];
    if (self == nil || !VirtualDisplay.isSupported) {
        return nil;
    }
    // The display lives for as long as anything holds it, an autorelease pool included.
    @autoreleasepool {
        id<DisplayDescriptor> descriptor = [[descriptorClass() alloc] init];
        descriptor.queue = dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0);
        descriptor.name = name;
        descriptor.maxPixelsWide = width;
        descriptor.maxPixelsHigh = height;
        descriptor.sizeInMillimeters = CGSizeMake(width / kPointsPerInch * 25.4, height / kPointsPerInch * 25.4);
        descriptor.vendorID = kVendor;
        descriptor.productID = kProduct;
        descriptor.serialNum = kSerial;

        id mode = [(id<DisplayMode>)[modeClass() alloc] initWithWidth:width height:height refreshRate:kRefreshRate];
        id<DisplaySettings> settings = [[settingsClass() alloc] init];
        settings.hiDPI = 0;
        settings.modes = mode == nil ? @[] : @[mode];

        id<Display> display = [(id<Display>)[displayClass() alloc] initWithDescriptor:descriptor];
        if (display == nil || ![display applySettings:settings] || display.displayID == kCGNullDirectDisplay) {
            return nil;
        }
        _display = display;
        _displayID = display.displayID;
    }
    return self;
}

- (void)close {
    @autoreleasepool {
        _display = nil;
    }
}

@end
