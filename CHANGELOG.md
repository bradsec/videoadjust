# Changelog

Newest releases appear first. Version numbers match `package.json`.

## [0.32.0] - 2026-12-25

### Changed

- Start editing MKV, WebM and MPEG-TS files while the browser measures exact rates for export.

## [0.31.4] - 2026-12-24

### Changed

- Cleaned up export and settings code without changing behaviour.

## [0.31.3] - 2026-12-24

### Fixed

- The result comparison lines up cropped, rotated, mirrored and fitted videos with the original and dims the areas removed by cropping.
- Exports with Fit, an overlay, captions, a style or cuts keep the picture upright when the chosen rotation cancels the rotation stored in the file, as in some phone videos.

## [0.31.2] - 2026-12-24

### Fixed

- Files with several video tracks export only the one shown in the preview, so the result stays within the target size.
- Updating the app reuses unchanged files, so later updates download about 0.3 MB after a small change instead of about 4 MB. A wrong file from the server is no longer kept.
- Saved PNG and JPEG frames include the cut fade shown in the preview.
- GIFs start on the right frame after a cut or trim in files with millisecond timestamps, such as MKV.
- The number of changed settings no longer counts a cut or a target size more than once.

## [0.31.1] - 2026-12-24

### Fixed

- The Save frame as PNG and Save frame as JPEG buttons show their icons again. They were blank since 0.30.0.

## [0.31.0] - 2026-12-24

### Changed

- GIF export and the GIF colour preview use a new built-in encoder. It is several times faster and shows colours more accurately. Files are about the same size, though some detailed clips come out larger.

### Removed

- The gifenc library is no longer included.

## [0.30.0] - 2026-12-24

### Added

- Before cut pauses the preview up to a second before a cut, so you can play through the join.
- Go to start pauses the preview at the start of a caption.
- Save source captions downloads your captions as an SRT file timed to the source video, so you can import them again later.
- Back to editing on every result returns to the same tool with its settings.

### Changed

- Choose another video keeps the current project until you pick a file, and asks first if there are edits. Start over asks first when the new file has not been downloaded, and the browser warns before closing with unsaved work.
- Extract audio always takes only the primary audio track. M4A files used to include every track.
- Add cut inside an existing cut extends it, and the app says when there is no room or the 20-cut limit is reached.
- Importing captions says how many were shortened to 500 characters or left out.
- Every menu shows an arrow, reset buttons are available only when there is something to reset, and labels use Australian spelling.
- Mediabunny and its AAC, MP3 and AC-3 extension packages are upgraded from 1.66.0 to 1.66.8. The local patch for WebKit AAC audio is gone, because Mediabunny now includes the fix.
- Fonts, build tools and test tools are updated, which clears all known security advisories in the development tools.

### Fixed

- A failed export with cuts, mixed audio or added audio no longer erases the existing file you chose to replace.
- Reset to auto on Metadata keeps source tags such as location and device stripped. Before, it turned them back on for the export.
- Cuts remove exactly the chosen frames when the export keeps the source frame rate, including 29.97 fps and MKV files, and variable frame rate videos show the right picture after a cut.
- GIFs no longer show a removed frame where two kept parts join.
- GIF export and frame saving work when a video starts later than its audio.
- MP3 and WAV extraction work on files with several audio tracks.
- Saving a frame while the preview copy is still being prepared uses the full-resolution original.
- Make it smaller always lowers the estimated size. It could raise the bitrate or leave it unchanged.
- Raising a target size or turning it off brings back the resolution, quality and audio bitrate you chose, and the target counts every audio track in the export.
- Switching the format from WebM back to MP4 returns the audio to AAC, which more players support.
- Videos with an odd width or height above 1920 pixels can be exported at full size.
- The result comparison, audio result waveform and added-audio waveform follow cuts, and the preview plays the cut fade when no other audio setting is changed.
- An edit that would leave no footage is refused with a reason, instead of bringing removed footage back.
- Editing a trim, cut or caption time keeps keyboard focus, no longer swallows the next click, and does not round a time you did not change. An invalid caption time shows why.
- A captions file still loading when you change video, change or clear captions, or reset is no longer applied, and an image overlay turned off while it loads stays off.
- SRT files with spaces on blank lines import correctly, text after a blank line inside a caption is kept, and position codes such as `{\an8}` no longer appear in captions. Mistyped arrows, missing blank lines and stray numbers no longer put times or cue numbers on the video, and text such as `a < b and c > d` is kept.
- Typing a trim or cut of exactly 0.1 seconds works and keeps both times.
- The Resolution menu shows the right size after changing Fit to aspect.
- Narrow and short screens no longer hide header text or settings, and the GIF summary fits its panel.

## [0.29.3] - 2026-11-14

### Changed

- The README credits link to each project's source repository.

## [0.29.2] - 2026-11-14

### Changed

- The README is shorter and aimed at users. Development, deployment and browser details moved to `docs/development.md`, and credits and licence audits moved to `docs/third-party.md`.
- The README screenshot shows the current home screen.

## [0.29.1] - 2026-11-14

### Changed

- Mediabunny and its AAC, MP3 and AC-3 extension packages are upgraded from 1.62.1 to 1.66.0, with many upstream fixes.
- Mediabunny carries a small patch so WebKit browsers keep exporting AAC audio.

## [0.29.0] - 2026-11-01

### Added

- Local preview copy for HDR, 10-bit and Dolby-audio files. Where the browser supports Media Source Extensions, the copy starts playing after about 2 seconds while the rest converts.
- Preview preparation and buffering status sits in the middle of the preview picture.
- Results for sources above 1080p, or that needed a preview copy, show the new video alone with a Compare with original button.

### Fixed

- The preview warns when the browser shows a black picture, seen with 10-bit video in Chrome on some Linux/NVIDIA setups.
- The sound notice now explains when preview sound is unavailable because the browser cannot play the source audio.
- Exports no longer drop frames and show the next frame twice, which made converted videos stutter. Matroska (MKV) sources with millisecond timestamps lost about one frame in three.
- Exports in Safari now respect the target size when keeping a standard source frame rate.

## [0.28.1] - 2026-11-01

### Fixed

- Exports in Safari and other WebKit browsers no longer stall and fail when the video has AAC audio. A WebKit audio decoder issue gave the last audio frame an earlier timestamp, so the new file could not be written.

### Changed

- Mediabunny and its AAC, MP3 and AC-3 extension packages are held at 1.62.1 because of a WebKit audio decoder issue.

## [0.28.0] - 2026-11-01

### Added

- AC-3 and E-AC-3 (Dolby Digital and Dolby Digital Plus) audio, including 5.1 surround, now decodes in browsers without a native decoder, such as Chrome on Linux. The decoder from `@mediabunny/ac3` loads only when a file needs it, so such files export with stereo AAC audio instead of failing.

### Changed

- Updated Mediabunny and its AAC, MP3 and AC-3 extension packages from 1.62.0 to 1.65.0. Exported AAC audio now compensates for the encoder's priming delay, so audio and video stay aligned to the sample.

### Fixed

- A source whose audio the browser cannot decode now exports its video without audio, matching the Audio tracks section, instead of failing with "audio track: undecodable_source_codec".
- An export that cannot convert with the chosen settings now fails before the save picker opens, so it no longer leaves a partial file behind.
- A video whose audio codec the browser cannot play, such as E-AC-3 or DTS, now shows its preview without sound instead of "This browser cannot play the preview".
- Adding music to a video whose own audio cannot be decoded, such as DTS or TrueHD, now exports the music instead of failing after the save picker opens.

## [0.27.3] - 2026-10-31

### Changed

- Home screen and installed app icons now use the same va monogram as the logo in the app header.

## [0.27.2] - 2026-10-30

### Fixed

- Dragging a trim handle past a cut and back no longer deletes the cut, and master fades and the added-audio offset no longer shrink for good. Cuts outside the trim are kept and return when the trim widens.
- WebVTT character references such as `&amp;` and `&lt;` now show as `&` and `<` in captions instead of the escape text.

## [0.27.1] - 2026-10-28

### Fixed

- The preview no longer flashes the removed footage between a fade out and the fade in; it stays black until playback skips past the cut.
- Setting a cut's Start past its End, or End before its Start, now moves the cut at its current length instead of showing a validation error.

### Changed

- Tidied the Cut sections layout: Add cut sits beside the heading, each cut's Start, End and Remove line up in columns, and the transition controls share one compact row.

## [0.27.0] - 2026-10-28

### Added

- Added a Fade through black transition for Cut sections, with a 0.25 to 1 second duration, in preview, Shrink, Extract audio, and GIF.

## [0.26.3] - 2026-10-28

### Changed

- Style Intensity and Film grain's Grain size sliders now start in the centre. The centre renders the same strength as before, and the full range stays available.

## [0.26.2] - 2026-10-28

### Changed

- Super 8 dust now varies in size, shape, angle and density, with occasional hairs and light flecks, instead of identical round specks on a grid.

## [0.26.1] - 2026-10-28

### Changed

- Tuned styles against real footage: finer, quieter film grain; lens-like chromatic aberration instead of a wide smear; stronger MiniDV sharpening, cool whites and edge noise; a lighter, less muddy pastel matte.

### Fixed

- Film halation now rims highlights in red-orange instead of tinting large bright areas such as skies.

## [0.26.0] - 2026-10-28

### Added

- Added Super 8 film, MiniDV camcorder, Film halation, Pastel matte, and CRT screen styles.

## [0.25.0] - 2026-10-28

### Added

- Added Captions to burn timed text into Shrink, GIF, live preview, and saved frames, with SRT and WebVTT import.

## [0.24.0] - 2026-10-28

### Added

- Added Cut sections in Trim to remove and join multiple ranges in Shrink, Extract audio, and GIF exports.

## [0.23.0] - 2026-10-28

### Added

- Added Fit to aspect for Shrink, GIF, live preview, and saved frames, with blur, black, or solid colour backgrounds.

## [0.22.27] - 2026-10-27

### Changed

- Centered the Show original switch at the top of the video frame on phones.

## [0.22.26] - 2026-10-27

### Fixed

- Centered the Play and Pause icons in the phone live-preview button.

## [0.22.25] - 2026-10-27

### Changed

- On phones, hid the styled preview label and made Show original a single fixed switch pill.

## [0.22.24] - 2026-10-27

### Fixed

- Kept the styled preview frame and corner pills in place when showing the original. On phones, narrow frames place the style label below the fixed button and hide it in original view.

## [0.22.23] - 2026-10-27

### Fixed

- Kept About's Close button visible on phones and returned focus to the About button after closing.

## [0.22.22] - 2026-10-27

### Fixed

- Removed empty gaps between Help sections on desktop.

## [0.22.21] - 2026-10-27

### Added

- Added a Help dialog with tools, trim controls, shortcuts, settings, and export guidance.

## [0.22.20] - 2026-10-27

### Fixed

- Kept only the video pinned on phones, with compact styled preview controls below it and Show original on the stage.

## [0.22.19] - 2026-10-27

### Fixed

- Kept the phone preview pinned through the Prepare inspector and added space below its bottom edge.

## [0.22.18] - 2026-10-27

### Changed

- Moved kept duration to the Trim header and grouped frame steps around a playhead time readout with hundredths, so each frame step shows.

## [0.22.17] - 2026-10-27

### Changed

- Kept the capped video preview visible above Trim controls while scrolling on phones.

## [0.22.16] - 2026-10-27

### Added

- Added previous and next frame controls beside the kept duration, with comma and period shortcuts across all three tools.

## [0.22.15] - 2026-10-27

### Fixed

- Muted GIF preview audio from the video and mixed tracks, and restored the player's previous mute state when switching tools.

## [0.22.14] - 2026-10-27

### Changed

- Compacted the Trim start and end controls into a row below the waveform, with the kept duration between them.

## [0.22.13] - 2026-10-26

### Fixed

- Styled live preview stuttered on iPhone/iPad Safari because each frame went video -> 2D canvas -> texImage2D(canvas), costing 14-56 ms per frame on device. The preview now uploads the video element directly (1.4-2.3 ms), applies crop, rotation and mirroring in a GPU pass, and uses a WebGL context that does not preserve its drawing buffer. The smaller render size in 0.22.11 did not fix the stutter.

## [0.22.12] - 2026-10-26

### Changed

- Replaced app icons with Lucide icons and gave GIF its own tab icon.
- Hid Theater mode on touch tablets where it barely changed the layout.

## [0.22.11] - 2026-10-26

### Changed

- Rendered styled and GIF previews at display size, capped by output size, to reduce preview work.

## [0.22.10] - 2026-10-25

Maintenance release; no app behavior changed.

## [0.22.9] - 2026-10-25

### Added

- Added a boomerang GIF loop option.

## [0.22.8] - 2026-10-25

### Fixed

- Applied the selected GIF colour palette in the live preview.

## [0.22.7] - 2026-10-25

### Changed

- Updated the About dialog's support link to Ko-fi.

## [0.22.6] - 2026-10-25

### Fixed

- Named GIF downloads `-animated.gif` instead of `-gif.gif`.
- Removed the duplicate format label from GIF results.

## [0.22.5] - 2026-10-25

### Fixed

- Kept the Export button label consistent for copied and re-encoded exports.

## [0.22.4] - 2026-10-25

Maintenance release; no app behavior changed.

## [0.22.3] - 2026-10-25

### Fixed

- Kept user fonts selected and showed an error when deleting their saved copy failed.
- Reported user fonts as saved only after storage committed.
- Named the saved file when sharing a disk-streamed export failed.

## [0.22.2] - 2026-10-25

Maintenance release; no app behavior changed.

## [0.22.1] - 2026-10-25

### Added

- Added Reset trim and Reset original audio controls.

### Changed

- Centered 0 dB on track volume sliders.

## [0.22.0] - 2026-10-25

### Changed

- Led app and site copy with private, local video editing and clarified large-file handling.
- Kept comparison labels near the wipe line and waveform lanes stable while loading.
- Showed mixed-audio loudness measurement progress and kept iOS toasts from pausing after a tap.

## [0.21.4] - 2026-10-25

### Fixed

- Kept overlay percentage values and their `%` unit inside one field.

## [0.21.3] - 2026-10-25

### Fixed

- Kept Edit controls from overlapping on phones.

## [0.21.2] - 2026-10-25

### Fixed

- Scheduled added audio on the audio clock to stop preview stutter from repeated seeks.

### Added

- Allowed negative added-track offsets and dragging or keyboard nudging of its waveform lane.

## [0.21.1] - 2026-10-25

### Changed

- Moved audio waveform lanes beneath the trim filmstrip.

## [0.21.0] - 2026-10-25

### Added

- Mixed original and added audio with per-track volume, offsets, looping and live preview.
- Added per-track waveforms, Reset all, and toast confirmations.

### Changed

- Grouped inspector settings into sections with change counts.
- Matched preview resolution and frame rate to lower output settings.
- Stripped source metadata by default.

## [0.20.1] - 2026-10-25

### Changed

- Replaced gain and fade fields with live sliders and accessible value readouts.

## [0.20.0] - 2026-10-25

### Added

- Added audio gain, fades and loudness normalization with audible preview.
- Added exposure, contrast, saturation and temperature controls.
- Added exact trim and saving the edited current frame as PNG or JPEG.

### Fixed

- Warned when an export saved without its selected style after a renderer failure.

## [0.19.0] - 2026-10-25

### Added

- Labeled the selected style over the live preview.

### Changed

- Adapted trim thumbnails to strip width and aspect ratio.
- Scaled grain size with output resolution.

## [0.18.1] - 2026-10-25

### Changed

- Combined trim time readouts with editable fields and compact Set buttons.

## [0.18.0] - 2026-10-25

### Added

- Added desktop Theater mode, a timeline ruler, scrubbing and typed trim times.

## [0.17.4] - 2026-10-25

### Changed

- Renamed the style panel heading to Style Filter.

## [0.17.3] - 2026-10-25

### Changed

- Refined glitch, bloom, diffusion, black-and-white, duotone and cinematic looks.

## [0.17.2] - 2026-10-25

### Added

- Added tape, chroma and sync artifacts to the VHS style.

## [0.17.1] - 2026-10-25

### Changed

- Softened VHS and glitch effects and strengthened soft diffusion.

## [0.17.0] - 2026-10-25

### Added

- Added ten WebGL video styles for live preview and video or GIF export.

## [0.16.5] - 2026-10-24

### Changed

- Enlarged and centered the desktop drop zone and moved About to the header.

## [0.16.4] - 2026-10-24

### Changed

- Showed the app name beside the footer version and shortened the About button.

## [0.16.3] - 2026-10-24

### Fixed

- Moved focus into the prepare and editor views when they opened.
- Added click and tap placement controls for crop and overlays, with larger targets.
- Explained blocked GIF export beside the phone and tablet action button.

## [0.16.2] - 2026-10-24

### Changed

- Lowercased the app name across the interface and made About a footer button.

## [0.16.1] - 2026-10-24

### Changed

- Linked the footer icon and version to the repository.

## [0.16.0] - 2026-10-24

### Added

- Added a support link to the About dialog.

## [0.15.0] - 2026-10-24

### Added

- Added crop and overlay position resets and hover tips for settings and editors.

### Changed

- Grouped overlay controls and kept Show original in the same preview controls.

## [0.14.0] - 2026-10-24

### Changed

- Made the desktop inspector scroll independently so the preview stays visible.

## [0.13.0] - 2026-10-24

### Added

- Paired overlay percentage sliders with precise number fields and accessible value readouts.

## [0.12.0] - 2026-10-24

### Added

- Showed rotation, mirroring, crop and overlays live in preview, with a Show original toggle.

## [0.11.4] - 2026-10-24

### Fixed

- Preserved GIF settings after transform edits and accepted source-capped frame rates.
- Copied AAC only when channel count stayed the same and skipped needless encoder checks for copied video.
- Kept the precached page for offline navigation and removed deleted custom fonts from the document.

## [0.11.3] - 2026-10-24

### Fixed

- Scrolled to the top when switching screens.

## [0.11.2] - 2026-10-23

### Changed

- Kept rotation, mirroring and crop controls in the visual editor only.

## [0.11.1] - 2026-10-23

### Fixed

- Prevented iOS tap and focus zoom.

## [0.11.0] - 2026-10-23

### Added

- Previewed exports saved directly to disk on the result screen.

### Changed

- Clarified export completion times and warning colours.

## [0.10.2] - 2026-10-23

### Fixed

- Limited GIF exports to 30 seconds and explained the limit beside Export GIF.

## [0.10.1] - 2026-10-23

### Fixed

- Restored the footer version and tightened footer and About typography.

## [0.10.0] - 2026-10-23

### Changed

- Switched to a dark-only theme, cool grey palette and new app mark.
- Added an About dialog with version, offline use, credits and licences.

## [0.9.3] - 2026-10-23

### Changed

- Turned checkboxes into accessible switches and reorganized overlay settings.
- Showed Position overlay only when content could be moved.

## [0.9.2] - 2026-10-23

### Changed

- Put file details first and moved crop and overlay editors into the preview area.

## [0.9.1] - 2026-10-23

### Fixed

- Showed an expected size range while an in-memory export was still assembling.

### Changed

- Renamed the overlay Legibility control to Text effect.

## [0.9.0] - 2026-10-23

### Added

- Added text and image overlays to video and GIF exports, with bundled or saved custom fonts.
- Added drag and keyboard controls for overlay placement.

## [0.8.0] - 2026-10-23

### Added

- Added target file sizes for Shrink, with automatic bitrate and resolution adjustment and a smaller retry after overshoot.

## [0.7.2] - 2026-10-23

### Changed

- Made GIF Size set the long edge and lowered default size and colour count.

## [0.7.1] - 2026-10-23

### Added

- Added GIF file-size modes that use delta frames for smaller animations.

## [0.7.0] - 2026-10-23

### Added

- Added animated GIF export with trim, transform, size, frame-rate, loop and colour controls.

## [0.6.0] - 2026-10-23

### Added

- Added a visual crop and rotate editor with presets, handles and keyboard controls.

### Fixed

- Prevented squashed cropped exports in WebKit.

## [0.5.0] - 2026-10-23

### Added

- Added rotate, mirror, crop, output metadata, keyframe interval and source diagnostics.

## [0.4.1] - 2026-10-23

### Fixed

- Corrected tablet, phone, result and progress layouts after visual review.

## [0.4.0] - 2026-10-22

### Changed

- Redesigned the app as a canvas and inspector workspace with an ink and chartreuse palette.

## [0.3.1] - 2026-10-22

### Changed

- Renamed the app VideoAdjust and updated its interface and icons.

### Fixed

- Kept trim and comparison time counters from changing width during playback.

## [0.3.0] - 2026-10-22

### Added

- Added Extract audio with MP3, M4A and WAV export, audio settings and a result player.

### Fixed

- Kept MP3 duration and seeking data in files saved directly to disk.

## [0.2.0] - 2026-10-22

### Changed

- Renamed the app videomate and broadened its copy beyond shrinking videos for sharing.
- Added the version and repository link to the footer.

## [0.1.0] - 2026-10-22

### Added

- Added private browser-based video conversion with automatic settings, trim, progress, results and comparison.
- Added offline support and direct-to-disk output where available.

### Fixed

- Rejected undecodable video and preserved quality across size changes.
