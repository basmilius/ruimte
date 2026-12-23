//! One WebRTC call with audio both ways, as a state machine without sockets: the caller carries the datagrams.
use std::ffi::{c_char, CStr, CString};
use std::net::SocketAddr;
use std::time::Instant;
use str0m::change::{SdpAnswer, SdpPendingOffer};
use str0m::format::Codec;
use str0m::media::{Direction, Frequency, MediaKind, MediaTime, Mid};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, IceConnectionState, Input, Output, Rtc};

pub struct Call {
    rtc: Rtc,
    mid: Option<Mid>,
    pending: Option<SdpPendingOffer>,
    local: SocketAddr,
    samples: u64,
    data: Vec<u8>,
    destination: CString,
}

/// What `rtc_poll` found. `data` and `destination` hold until the next call.
#[repr(C)]
pub struct Found {
    /// 0 wait `value` milliseconds, 1 send `data` to `destination`, 2 an Opus packet, 3 a state in `value`,
    /// 4 a message on the data channel, 5 the call is over.
    kind: i32,
    value: i64,
    data: *const u8,
    length: usize,
    destination: *const c_char,
}

#[no_mangle]
pub extern "C" fn rtc_new() -> *mut Call {
    let mut rtc = Rtc::builder().clear_codecs().enable_opus(true, false).build(Instant::now());
    // The far end answers whoever knocks, so the address in the offer only has to be one.
    let local: SocketAddr = "192.0.2.1:50000".parse().unwrap();
    rtc.add_local_candidate(Candidate::host(local, "udp").unwrap());
    Box::into_raw(Box::new(Call {
        rtc,
        mid: None,
        pending: None,
        local,
        samples: 0,
        data: Vec::new(),
        destination: CString::default(),
    }))
}

/// # Safety
/// `call` comes from `rtc_new` and is used no more.
#[no_mangle]
pub unsafe extern "C" fn rtc_free(call: *mut Call) {
    drop(Box::from_raw(call));
}

/// # Safety
/// The text goes back through `rtc_free_text`.
#[no_mangle]
pub unsafe extern "C" fn rtc_offer(call: *mut Call) -> *mut c_char {
    let call = &mut *call;
    let mut change = call.rtc.sdp_api();
    call.mid = Some(change.add_media(MediaKind::Audio, Direction::SendRecv, None, None, None));
    change.add_channel("oai-events".to_string());
    let Some((offer, pending)) = change.apply() else { return std::ptr::null_mut() };
    call.pending = Some(pending);
    CString::new(offer.to_sdp_string()).unwrap().into_raw()
}

/// # Safety
/// `text` comes from `rtc_offer`.
#[no_mangle]
pub unsafe extern "C" fn rtc_free_text(text: *mut c_char) {
    drop(CString::from_raw(text));
}

/// # Safety
/// `sdp` is a C string.
#[no_mangle]
pub unsafe extern "C" fn rtc_answer(call: *mut Call, sdp: *const c_char) -> bool {
    let call = &mut *call;
    let (Some(pending), Ok(sdp)) = (call.pending.take(), CStr::from_ptr(sdp).to_str()) else { return false };
    let Ok(answer) = SdpAnswer::from_sdp_string(sdp) else { return false };
    call.rtc.sdp_api().accept_answer(pending, answer).is_ok()
}

/// # Safety
/// `source` is a C string and `data` holds `length` bytes.
#[no_mangle]
pub unsafe extern "C" fn rtc_receive(call: *mut Call, source: *const c_char, data: *const u8, length: usize) {
    let call = &mut *call;
    let Some(source) = CStr::from_ptr(source).to_str().ok().and_then(|text| text.parse().ok()) else { return };
    let Ok(contents) = std::slice::from_raw_parts(data, length).try_into() else { return };
    let receive = Receive { proto: Protocol::Udp, source, destination: call.local, contents };
    if call.rtc.handle_input(Input::Receive(Instant::now(), receive)).is_err() {
        call.rtc.disconnect();
    }
}

/// Sends 20 ms of Opus.
///
/// # Safety
/// `data` holds `length` bytes.
#[no_mangle]
pub unsafe extern "C" fn rtc_send(call: *mut Call, data: *const u8, length: usize) -> bool {
    let call = &mut *call;
    let time = MediaTime::new(call.samples, Frequency::FORTY_EIGHT_KHZ);
    call.samples += 960;
    let Some(writer) = call.mid.and_then(|mid| call.rtc.writer(mid)) else { return false };
    let Some(pt) = writer.payload_params().find(|params| params.spec().codec == Codec::Opus).map(|params| params.pt())
    else {
        return false;
    };
    writer.write(pt, Instant::now(), time, std::slice::from_raw_parts(data, length).to_vec()).is_ok()
}

/// # Safety
/// `found` is a place to write to.
#[no_mangle]
pub unsafe extern "C" fn rtc_poll(call: *mut Call, found: *mut Found) {
    let call = &mut *call;
    let _ = call.rtc.handle_input(Input::Timeout(Instant::now()));
    let (kind, value) = loop {
        if !call.rtc.is_alive() {
            break (5, 0);
        }
        match call.rtc.poll_output() {
            Err(_) => {
                call.rtc.disconnect();
                break (5, 0);
            }
            Ok(Output::Timeout(at)) => {
                call.data.clear();
                break (0, at.saturating_duration_since(Instant::now()).as_millis() as i64);
            }
            Ok(Output::Transmit(transmit)) => {
                call.data = transmit.contents.to_vec();
                call.destination = CString::new(transmit.destination.to_string()).unwrap();
                break (1, 0);
            }
            Ok(Output::Event(Event::MediaData(media))) => {
                call.data = media.data.to_vec();
                break (2, media.time.numer() as i64);
            }
            Ok(Output::Event(Event::IceConnectionStateChange(state))) => {
                break (
                    3,
                    match state {
                        IceConnectionState::New => 0,
                        IceConnectionState::Checking => 1,
                        IceConnectionState::Connected | IceConnectionState::Completed => 2,
                        IceConnectionState::Disconnected => 3,
                    },
                );
            }
            Ok(Output::Event(Event::Connected)) => break (3, 4),
            Ok(Output::Event(Event::ChannelData(message))) => {
                call.data = message.data.to_vec();
                break (4, 0);
            }
            Ok(Output::Event(_)) => {}
        }
    };
    found.write(Found {
        kind,
        value,
        data: call.data.as_ptr(),
        length: call.data.len(),
        destination: call.destination.as_ptr(),
    });
}
