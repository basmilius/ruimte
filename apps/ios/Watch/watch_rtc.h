#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct RtcCall RtcCall;

/// 0 wait `value` milliseconds, 1 send `data` to `destination`, 2 an Opus packet, 3 a state in `value`,
/// 4 a message on the data channel, 5 the call is over. The pointers hold until the next poll.
typedef struct {
    int32_t kind;
    int64_t value;
    const uint8_t *data;
    size_t length;
    const char *destination;
} RtcFound;

RtcCall *rtc_new(void);
void rtc_free(RtcCall *call);
char *rtc_offer(RtcCall *call);
void rtc_free_text(char *text);
bool rtc_answer(RtcCall *call, const char *sdp);
void rtc_receive(RtcCall *call, const char *source, const uint8_t *data, size_t length);
bool rtc_send(RtcCall *call, const uint8_t *data, size_t length);
void rtc_poll(RtcCall *call, RtcFound *found);
