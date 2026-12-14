// Añade una pista de audio (AAC .m4a) a un MP4 sin volver a codificar el video (macOS, AVFoundation).
// swift herramientas/unir-audio.swift <video.mp4> <audio.m4a> <salida.mp4>
import AVFoundation
import Foundation

let a = CommandLine.arguments
let video = AVURLAsset(url: URL(fileURLWithPath: a[1])), audio = AVURLAsset(url: URL(fileURLWithPath: a[2]))
let out = URL(fileURLWithPath: a[3])
let comp = AVMutableComposition()
let dur = video.duration
let vt = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
try! vt.insertTimeRange(CMTimeRange(start: .zero, duration: dur), of: video.tracks(withMediaType: .video)[0], at: .zero)
let at = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
let src = audio.tracks(withMediaType: .audio)[0]
try! at.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(dur, audio.duration)), of: src, at: .zero)
try? FileManager.default.removeItem(at: out)
let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough)!
ex.outputURL = out
ex.outputFileType = .mp4
ex.shouldOptimizeForNetworkUse = true
let sem = DispatchSemaphore(value: 0)
ex.exportAsynchronously { sem.signal() }
sem.wait()
print(ex.status == .completed ? "MP4 con audio: \(out.path)" : "Error: \(String(describing: ex.error))")
if ex.status != .completed { exit(1) }
