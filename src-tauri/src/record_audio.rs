//! Audio capture for the screen recorder.
//!
//! cpal 0.18's WASAPI backend transparently opens an output endpoint in
//! loopback mode when it is used to build an input stream, so system sound and
//! microphones share a single capture path. Device callbacks decode and
//! downmix/resample into 16-bit stereo PCM; a writer thread streams that PCM to
//! a WAV file. Nothing is kept unbounded in memory and no C/C++ audio runtime is
//! bundled.

use std::fs::File;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Data, SampleFormat, StreamConfig};

use crate::logger::Logger;

/// The recorder always writes 48 kHz, 16-bit, stereo PCM WAV files.
pub const TARGET_SAMPLE_RATE: u32 = 48_000;
pub const TARGET_CHANNELS: u16 = 2;
pub const TARGET_BITS_PER_SAMPLE: u16 = 16;
/// Bytes per frame: 2 channels × 16-bit samples.
pub const TARGET_BLOCK_ALIGN: u16 = TARGET_CHANNELS * TARGET_BITS_PER_SAMPLE / 8;
pub const TARGET_BYTE_RATE: u32 = TARGET_SAMPLE_RATE * TARGET_BLOCK_ALIGN as u32;

/// Handle to a running capture thread. Dropping it stops the device stream and
/// waits for the WAV header to be finalized.
pub struct AudioRecorder {
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<Result<u64, String>>>,
}

impl AudioRecorder {
    /// Starts capturing `mode` (`system` = default output loopback,
    /// `microphone` = selected/default input) into `path`.
    ///
    /// Device setup happens on the worker thread; this call waits (bounded) for
    /// the stream to start so failures are reported to the caller immediately.
    pub fn start(
        path: PathBuf,
        mode: &str,
        microphone_id: &str,
        logger: Logger,
    ) -> Result<Self, String> {
        if mode == "mute" {
            return Err("静音模式不启动音频采集。".to_string());
        }
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = stop.clone();
        let mode = mode.to_string();
        let microphone_id = microphone_id.to_string();
        let thread_logger = logger.clone();
        let path_for_thread = path.clone();
        let worker = thread::Builder::new()
            .name("lexora-record-audio".to_string())
            .spawn(move || {
                run_capture(
                    path_for_thread,
                    &mode,
                    &microphone_id,
                    thread_stop,
                    ready_tx,
                    thread_logger,
                )
            })
            .map_err(|error| format!("无法启动音频采集线程：{error}"))?;

        match ready_rx.recv_timeout(Duration::from_secs(6)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                worker: Some(worker),
            }),
            Ok(Err(error)) => {
                let _ = worker.join();
                Err(error)
            }
            Err(_) => {
                stop.store(true, Ordering::Release);
                let _ = worker.join();
                Err("音频设备初始化超时。".to_string())
            }
        }
    }

    /// Stops the stream, finalizes the WAV header and returns the number of
    /// captured 48 kHz stereo frames.
    pub fn stop(mut self) -> Result<u64, String> {
        self.stop.store(true, Ordering::Release);
        match self.worker.take() {
            Some(worker) => worker
                .join()
                .map_err(|_| "音频采集线程异常退出。".to_string())?,
            None => Ok(0),
        }
    }
}

impl Drop for AudioRecorder {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn run_capture(
    path: PathBuf,
    mode: &str,
    microphone_id: &str,
    stop: Arc<AtomicBool>,
    ready: SyncSender<Result<(), String>>,
    logger: Logger,
) -> Result<u64, String> {
    let prepared = prepare_device(mode, microphone_id);
    let (device, config, sample_format, description) = match prepared {
        Ok(prepared) => prepared,
        Err(error) => {
            logger.warn(&format!("record audio: device setup failed: {error}"));
            let _ = ready.send(Err(error.clone()));
            return Err(error);
        }
    };

    let channels = config.channels as usize;
    let sample_rate = config.sample_rate;
    let (pcm_tx, pcm_rx) = mpsc::channel::<Vec<i16>>();
    let mut converter = PcmDownmixer::new(sample_rate, channels, TARGET_SAMPLE_RATE);
    let error_state = Arc::new(Mutex::new(None::<String>));
    let callback_error_state = error_state.clone();
    let callback_logger = logger.clone();
    let callback_logger_ok = logger.clone();
    let description_for_error = description.clone();

    let stream_result = device.build_input_stream_raw(
        config,
        sample_format,
        move |data, _info| {
            let decoded = decode_raw_audio(data, sample_format);
            let pcm = converter.push(&decoded);
            if !pcm.is_empty() {
                // The writer drains this unbounded channel; dropping here would
                // lose a block if it momentarily lags behind the device.
                let _ = pcm_tx.send(pcm);
            }
        },
        move |error| {
            callback_logger.warn(&format!(
                "record audio: stream error from {description_for_error}: {error}"
            ));
            if let Ok(mut guard) = callback_error_state.lock() {
                *guard = Some(format!("音频流错误：{error}"));
            }
        },
        Some(Duration::from_secs(3)),
    );

    let stream = match stream_result {
        Ok(stream) => stream,
        Err(error) => {
            let message = format!("无法打开音频采集流：{error}");
            logger.warn(&format!("record audio: {message}"));
            let _ = ready.send(Err(message.clone()));
            return Err(message);
        }
    };
    if let Err(error) = stream.play() {
        let message = format!("无法启动音频采集流：{error}");
        logger.warn(&format!("record audio: {message}"));
        let _ = ready.send(Err(message.clone()));
        return Err(message);
    }

    let writer_path = path.clone();
    let writer = thread::Builder::new()
        .name("lexora-record-wav".to_string())
        .spawn(move || write_wav_file(&writer_path, pcm_rx));
    let writer = match writer {
        Ok(writer) => writer,
        Err(error) => {
            drop(stream);
            let message = format!("无法启动 WAV 写入线程：{error}");
            let _ = ready.send(Err(message.clone()));
            return Err(message);
        }
    };

    logger.info(&format!(
        "record audio: capturing {mode} from {description} at {sample_rate} Hz, {channels} ch, {sample_format:?} -> 48 kHz stereo s16 WAV"
    ));
    if ready.send(Ok(())).is_err() {
        drop(stream);
        let _ = writer.join();
        return Err("音频启动等待方已取消。".to_string());
    }

    while !stop.load(Ordering::Acquire) {
        thread::sleep(Duration::from_millis(15));
    }
    // Dropping the stream drops the callback closure and therefore the PCM
    // sender; the WAV writer sees channel EOF and finalizes the RIFF header.
    drop(stream);
    let frames = match writer.join() {
        Ok(result) => result?,
        Err(_) => Err("WAV 写入线程异常退出。".to_string())?,
    };
    let stream_error = error_state.lock().ok().and_then(|guard| guard.clone());
    if let Some(error) = stream_error {
        callback_logger_ok.warn(&format!(
            "record audio: capture ended after a stream error: {error}"
        ));
    }
    callback_logger_ok.info(&format!(
        "record audio: stopped after {frames} frames ({:.2}s)",
        frames as f64 / TARGET_SAMPLE_RATE as f64
    ));
    Ok(frames)
}

fn prepare_device(
    mode: &str,
    microphone_id: &str,
) -> Result<(cpal::Device, StreamConfig, SampleFormat, String), String> {
    let host = cpal::default_host();
    match mode {
        "system" => {
            let device = host
                .default_output_device()
                .ok_or_else(|| "未找到默认输出设备，无法采集系统声音。".to_string())?;
            let supported = device
                .default_output_config()
                .map_err(|error| format!("无法读取默认输出设备格式：{error}"))?;
            let description = device_display_name(&device);
            Ok((
                device,
                supported.config(),
                supported.sample_format(),
                description,
            ))
        }
        "microphone" => {
            let requested = microphone_id.trim();
            let device = if requested.is_empty() {
                host.default_input_device()
                    .ok_or_else(|| "未找到默认麦克风。".to_string())?
            } else {
                let parsed = requested
                    .parse::<cpal::DeviceId>()
                    .map_err(|error| format!("无效的麦克风设备 id：{error}"))?;
                host.device_by_id(&parsed)
                    .ok_or_else(|| "所选麦克风不存在或已被断开。".to_string())?
            };
            let supported = device
                .default_input_config()
                .map_err(|error| format!("无法读取麦克风输入格式：{error}"))?;
            let description = device_display_name(&device);
            Ok((
                device,
                supported.config(),
                supported.sample_format(),
                description,
            ))
        }
        other => Err(format!("不支持的音频模式：{other}")),
    }
}

fn device_display_name(device: &cpal::Device) -> String {
    device
        .description()
        .map(|description| description.name().to_string())
        .unwrap_or_else(|_| device.to_string())
}

/// Converts a raw cpal callback buffer into interleaved `f32` samples in
/// `[-1, 1]`. Unsupported/DSD formats yield an empty buffer (silence).
pub fn decode_raw_audio(data: &Data, format: SampleFormat) -> Vec<f32> {
    macro_rules! convert {
        ($ty:ty, $to:expr) => {
            data.as_slice::<$ty>()
                .map(|samples| samples.iter().map(|&sample| ($to)(sample)).collect())
                .unwrap_or_default()
        };
    }
    match format {
        SampleFormat::F32 => convert!(f32, |sample: f32| sample),
        SampleFormat::F64 => convert!(f64, |sample: f64| sample as f32),
        SampleFormat::I16 => convert!(i16, |sample: i16| sample as f32 / 32_768.0),
        SampleFormat::U16 => convert!(u16, |sample: u16| (sample as f32 - 32_768.0) / 32_768.0),
        SampleFormat::I32 => convert!(i32, |sample: i32| sample as f32 / 2_147_483_648.0),
        SampleFormat::U32 => convert!(u32, |sample: u32| {
            (sample as f32 - 2_147_483_648.0) / 2_147_483_648.0
        }),
        SampleFormat::I64 => convert!(i64, |sample: i64| sample as f32
            / 9_223_372_036_854_775_808.0),
        SampleFormat::U64 => convert!(u64, |sample: u64| {
            (sample as f32 - 9_223_372_036_854_775_808.0) / 9_223_372_036_854_775_808.0
        }),
        SampleFormat::I8 => convert!(i8, |sample: i8| sample as f32 / 128.0),
        SampleFormat::U8 => convert!(u8, |sample: u8| (sample as f32 - 128.0) / 128.0),
        // I24/U24 use the 4-byte container types in cpal; their scaled values
        // are close enough to the i32/u32 denominator for an audio mix.
        SampleFormat::I24 => convert!(i32, |sample: i32| sample as f32 / 2_147_483_648.0),
        SampleFormat::U24 => convert!(u32, |sample: u32| {
            (sample as f32 - 2_147_483_648.0) / 2_147_483_648.0
        }),
        _ => Vec::new(),
    }
}

/// Stateful stereo downmixer and linear resampler. Every device callback feeds
/// interleaved samples; output is 48 kHz stereo `i16`, independent of callback
/// buffer sizes (the resampler carries its fractional cursor across chunks).
pub struct PcmDownmixer {
    channels: usize,
    step: f64,
    input_frames: u64,
    next_output: u64,
    /// Last stereo frame of the previous callback. Held so an output sample
    /// whose interpolation interval straddles a callback boundary can be
    /// evaluated exactly when the next callback arrives.
    previous: Option<[f32; 2]>,
    output_frames: u64,
}

impl PcmDownmixer {
    pub fn new(input_rate: u32, channels: usize, output_rate: u32) -> Self {
        let input_rate = input_rate.max(1);
        let output_rate = output_rate.max(1);
        Self {
            channels: channels.max(1),
            step: input_rate as f64 / output_rate as f64,
            input_frames: 0,
            next_output: 0,
            previous: None,
            output_frames: 0,
        }
    }

    /// Feeds interleaved decoded samples and returns the next block of 48 kHz
    /// stereo PCM. Channel counts above two keep the first two channels; mono
    /// is duplicated to both sides.
    pub fn push(&mut self, interleaved: &[f32]) -> Vec<i16> {
        if interleaved.is_empty() || self.channels == 0 {
            return Vec::new();
        }
        let frames_count = interleaved.len() / self.channels;
        if frames_count == 0 {
            return Vec::new();
        }
        let mut frames: Vec<[f32; 2]> = Vec::with_capacity(frames_count);
        for frame in 0..frames_count {
            let base = frame * self.channels;
            let left = interleaved[base];
            let right = if self.channels > 1 {
                interleaved[base + 1]
            } else {
                left
            };
            frames.push([left, right]);
        }
        let mut out: Vec<i16> = Vec::new();
        let chunk_start = self.input_frames as i64;
        let available_end = chunk_start + frames.len() as i64;
        loop {
            // Global source position of the next output frame. Computing it
            // from the output index (instead of accumulating a cursor) avoids
            // floating-point drift and keeps whole-buffer and chunked output
            // byte-for-byte identical.
            let position = self.next_output as f64 * self.step;
            let floor = position.floor() as i64;
            // Need both neighbours to interpolate. The last source frame
            // stays pending until the next callback supplies the right
            // neighbour (or is simply dropped at end of stream, <1 frame).
            if floor + 1 >= available_end {
                break;
            }
            let first = if floor < chunk_start {
                self.previous.unwrap_or(frames[0])
            } else {
                frames[(floor - chunk_start) as usize]
            };
            let second = frames[((floor + 1) - chunk_start) as usize];
            let fraction = (position - floor as f64) as f32;
            let left = first[0] + (second[0] - first[0]) * fraction;
            let right = first[1] + (second[1] - first[1]) * fraction;
            out.push(float_to_i16(left));
            out.push(float_to_i16(right));
            self.next_output += 1;
        }
        self.previous = frames.last().copied();
        self.input_frames += frames.len() as u64;
        self.output_frames += (out.len() / 2) as u64;
        out
    }

    #[allow(dead_code)]
    pub fn output_frames(&self) -> u64 {
        self.output_frames
    }
}

/// Converts a normalized float sample into 16-bit PCM with saturation.
pub fn float_to_i16(value: f32) -> i16 {
    if value.is_nan() {
        return 0;
    }
    let scaled = value.clamp(-1.0, 1.0) * 32_767.0;
    scaled.round().clamp(i16::MIN as f32, i16::MAX as f32) as i16
}

/// Builds the 44-byte canonical PCM WAV header for 48 kHz stereo 16-bit data.
pub fn build_wav_header(data_bytes: u32) -> [u8; 44] {
    let mut header = [0u8; 44];
    header[0..4].copy_from_slice(b"RIFF");
    header[4..8].copy_from_slice(&(36u32.saturating_add(data_bytes)).to_le_bytes());
    header[8..12].copy_from_slice(b"WAVE");
    header[12..16].copy_from_slice(b"fmt ");
    header[16..20].copy_from_slice(&16u32.to_le_bytes());
    header[20..22].copy_from_slice(&1u16.to_le_bytes()); // PCM
    header[22..24].copy_from_slice(&TARGET_CHANNELS.to_le_bytes());
    header[24..28].copy_from_slice(&TARGET_SAMPLE_RATE.to_le_bytes());
    header[28..32].copy_from_slice(&TARGET_BYTE_RATE.to_le_bytes());
    header[32..34].copy_from_slice(&TARGET_BLOCK_ALIGN.to_le_bytes());
    header[34..36].copy_from_slice(&TARGET_BITS_PER_SAMPLE.to_le_bytes());
    header[36..40].copy_from_slice(b"data");
    header[40..44].copy_from_slice(&data_bytes.to_le_bytes());
    header
}

/// Streams PCM chunks to disk, then rewrites the RIFF/data sizes. Returns the
/// number of stereo 48 kHz frames written.
fn write_wav_file(path: &Path, receiver: Receiver<Vec<i16>>) -> Result<u64, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("无法创建音频临时目录：{error}"))?;
    }
    let mut file = File::create(path).map_err(|error| format!("无法创建 WAV 文件：{error}"))?;
    file.write_all(&build_wav_header(0))
        .map_err(|error| format!("无法写入 WAV 头：{error}"))?;
    let mut data_bytes: u64 = 0;
    let mut chunk_count: u64 = 0;
    for chunk in receiver {
        if chunk.is_empty() {
            continue;
        }
        let mut bytes = Vec::with_capacity(chunk.len() * 2);
        for sample in chunk {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        file.write_all(&bytes)
            .map_err(|error| format!("写入 WAV 音频数据失败：{error}"))?;
        data_bytes = data_bytes.saturating_add(bytes.len() as u64);
        chunk_count += 1;
    }
    if data_bytes > u32::MAX as u64 - 36 {
        return Err("音频过长，超出 WAV 32 位大小限制。".to_string());
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("无法回写 WAV 头：{error}"))?;
    file.write_all(&build_wav_header(data_bytes as u32))
        .map_err(|error| format!("无法回写 WAV 头：{error}"))?;
    file.flush()
        .map_err(|error| format!("刷新 WAV 文件失败：{error}"))?;
    let _ = chunk_count;
    Ok(data_bytes / (TARGET_BLOCK_ALIGN as u64))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_is_canonical_48k_stereo_pcm16() {
        let header = build_wav_header(192_000);
        assert_eq!(&header[0..4], b"RIFF");
        assert_eq!(
            u32::from_le_bytes(header[4..8].try_into().unwrap()),
            192_036
        );
        assert_eq!(&header[8..12], b"WAVE");
        assert_eq!(&header[12..16], b"fmt ");
        assert_eq!(u32::from_le_bytes(header[16..20].try_into().unwrap()), 16);
        assert_eq!(u16::from_le_bytes(header[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(header[22..24].try_into().unwrap()), 2);
        assert_eq!(
            u32::from_le_bytes(header[24..28].try_into().unwrap()),
            48_000
        );
        assert_eq!(
            u32::from_le_bytes(header[28..32].try_into().unwrap()),
            192_000
        );
        assert_eq!(u16::from_le_bytes(header[32..34].try_into().unwrap()), 4);
        assert_eq!(u16::from_le_bytes(header[34..36].try_into().unwrap()), 16);
        assert_eq!(&header[36..40], b"data");
        assert_eq!(
            u32::from_le_bytes(header[40..44].try_into().unwrap()),
            192_000
        );
    }

    #[test]
    fn downmix_handles_mono_stereo_and_multichannel_without_resampling() {
        let mut mono = PcmDownmixer::new(48_000, 1, 48_000);
        // The last source frame stays pending until a right neighbour arrives.
        let pcm = mono.push(&[0.5, -0.5, 0.25]);
        assert_eq!(pcm, vec![16_384, 16_384, -16_384, -16_384]);

        let mut stereo = PcmDownmixer::new(48_000, 2, 48_000);
        let pcm = stereo.push(&[1.0, 0.0, 0.0, -1.0, 0.5, 0.5]);
        assert_eq!(pcm, vec![32_767, 0, 0, -32_767]);

        let mut surround = PcmDownmixer::new(48_000, 4, 48_000);
        let pcm = surround.push(&[
            0.25, 0.75, 0.9, 0.9, -0.25, 0.0, 0.9, 0.9, 0.5, 0.5, 0.9, 0.9,
        ]);
        assert_eq!(pcm.len(), 4);
        assert_eq!(pcm[0], float_to_i16(0.25));
        assert_eq!(pcm[1], float_to_i16(0.75));
        assert_eq!(pcm[2], float_to_i16(-0.25));
        assert_eq!(pcm[3], 0);
        assert_eq!(stereo.output_frames(), 2);
    }

    #[test]
    fn resampler_preserves_duration_and_is_independent_of_chunk_boundaries() {
        let frames = 44_100usize;
        let mut input = Vec::with_capacity(frames * 2);
        for frame in 0..frames {
            let value = (frame as f32 * 0.01).sin() * 0.5;
            input.push(value);
            input.push(-value);
        }
        let mut whole = PcmDownmixer::new(44_100, 2, 48_000);
        let all = whole.push(&input);
        let mut chunked = PcmDownmixer::new(44_100, 2, 48_000);
        let mut split = Vec::new();
        for chunk in input.chunks(2 * 441) {
            split.extend(chunked.push(chunk));
        }
        assert_eq!(all, split);
        assert_eq!(whole.output_frames(), chunked.output_frames());
        let expected = 48_000f64;
        assert!((whole.output_frames() as f64 - expected).abs() <= 2.0);
        assert_eq!(all.len() / 2, whole.output_frames() as usize);
    }

    #[test]
    fn float_conversion_saturates_and_handles_nan() {
        assert_eq!(float_to_i16(0.0), 0);
        assert_eq!(float_to_i16(2.0), i16::MAX);
        assert_eq!(float_to_i16(-2.0), -32_767);
        assert_eq!(float_to_i16(f32::NAN), 0);
        assert_eq!(float_to_i16(1.0), 32_767);
        assert_eq!(float_to_i16(-1.0), -32_767);
    }

    #[test]
    fn wav_writer_finalizes_sizes_and_reports_frames() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("audio.wav");
        let (tx, rx) = mpsc::channel::<Vec<i16>>();
        let writer_path = path.clone();
        let writer = thread::spawn(move || write_wav_file(&writer_path, rx));
        tx.send(vec![100i16, -100, 200, -200, 1, -1, 2, -2])
            .unwrap();
        tx.send(vec![3i16, -3]).unwrap();
        drop(tx);
        let frames = writer.join().unwrap().unwrap();
        assert_eq!(frames, 5);
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(bytes.len(), 44 + 20);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 56);
        assert_eq!(u32::from_le_bytes(bytes[40..44].try_into().unwrap()), 20);
        assert_eq!(i16::from_le_bytes(bytes[44..46].try_into().unwrap()), 100);
        assert_eq!(i16::from_le_bytes(bytes[62..64].try_into().unwrap()), -3);
    }

    /// Manual device smoke test (ignored by default): opens the default WASAPI
    /// output as a loopback input through cpal 0.18 while PowerShell plays a
    /// generated 440 Hz WAV on the default output, then verifies the finalized
    /// 48 kHz stereo WAV contains captured frames. (Silent WASAPI output can
    /// suppress loopback callbacks entirely, so an active test tone is needed.)
    /// `cargo test real_audio_loopback_capture_smoke -- --ignored --nocapture`
    #[cfg(windows)]
    #[test]
    #[ignore = "requires a Windows audio output device"]
    fn real_audio_loopback_capture_smoke() {
        let temp = tempfile::tempdir().unwrap();
        let log = Logger::new(&temp.path().join("logs"), "record-audio-smoke");
        let path = temp.path().join("loopback.wav");
        // Generate a 1.2s stereo 48 kHz test tone and play it on the default
        // output via Windows PowerShell's SoundPlayer.
        let tone_path = temp.path().join("tone.wav");
        let tone_frames = TARGET_SAMPLE_RATE as usize * 12 / 10;
        let data_bytes = (tone_frames * TARGET_BLOCK_ALIGN as usize) as u32;
        let mut tone = Vec::with_capacity(44 + data_bytes as usize);
        tone.extend_from_slice(&build_wav_header(data_bytes));
        for index in 0..tone_frames {
            let sample = (index as f32 * 2.0 * std::f32::consts::PI * 440.0
                / TARGET_SAMPLE_RATE as f32)
                .sin()
                * 0.2;
            let pcm = float_to_i16(sample).to_le_bytes();
            tone.extend_from_slice(&pcm);
            tone.extend_from_slice(&pcm);
        }
        std::fs::write(&tone_path, tone).unwrap();
        let script = format!(
            "(New-Object System.Media.SoundPlayer '{}').PlaySync()",
            tone_path.to_string_lossy().replace('\'', "''")
        );
        let mut player = {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("spawn PowerShell SoundPlayer test tone")
        };
        thread::sleep(Duration::from_millis(180));
        let recorder = AudioRecorder::start(path.clone(), "system", "", log)
            .expect("default output loopback stream should start");
        thread::sleep(Duration::from_millis(750));
        let frames = recorder.stop().expect("audio capture should stop cleanly");
        let _ = player.wait();
        let bytes = std::fs::read(&path).expect("wav exists");
        println!(
            "loopback captured {frames} frames ({:.3}s), {} bytes",
            frames as f64 / TARGET_SAMPLE_RATE as f64,
            bytes.len()
        );
        assert!(
            frames > 0,
            "no audio callbacks arrived from the loopback device"
        );
        assert_eq!(
            bytes.len(),
            44 + frames as usize * TARGET_BLOCK_ALIGN as usize
        );
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(
            u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize,
            bytes.len() - 8
        );
        assert_eq!(
            u32::from_le_bytes(bytes[24..28].try_into().unwrap()),
            TARGET_SAMPLE_RATE
        );
        assert_eq!(
            u16::from_le_bytes(bytes[22..24].try_into().unwrap()),
            TARGET_CHANNELS
        );
        assert_eq!(
            u16::from_le_bytes(bytes[34..36].try_into().unwrap()),
            TARGET_BITS_PER_SAMPLE
        );
    }
}
