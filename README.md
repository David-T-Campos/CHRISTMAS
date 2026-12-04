# North Pole Command Center — XMAS26

Three-section Christmas operations app. React + Vite + PeerJS. Original 2025 source is preserved on backup/xmas25-before-2026-overhaul. New active interface does not use or mutate the old Firebase data.

## Operation

1. Open Operations and enter the agreed convenience PIN. **It is public source, not authentication.**
2. Start a session. Share the staff and audience invite links privately. Approve only the intended phones, individually. A random room ID plus explicit approval gates media and messages. The operator tab must remain open. No automatic camera or microphone activation.
3. Staff select Diana, Carolina or Guest. Guest can broadcast a consenting camera and receive announcements, not chat. Named performers can chat in their permitted rooms and choose voice listening/talkback. Camera and voice are separate streams. Camera audio is optional with explicit consent; camera quality and bitrate are requested, not guaranteed. Stop camera/talkback before acrobatics if equipment is unsafe.
4. Operator tests physical headphones/output and speaker routing before sending voice or public audio. Incoming private talkback is muted until a non-default output is selected and confirmed; mobile browsers can switch to speaker when earbuds disconnect. No automatic headset-route guarantee. 
5. Import legally obtained recordings, music and slide images on the operator computer. Files are stored in browser IndexedDB, never in the repository or a remote store. The background library plays in editable order, automatically crossfades into the next track and repeats all by default (including a single long mix). Performance and theatre libraries are manual-only. A performance or theatre cue interrupts background playback; Resume background recalls the last background track and its position for the current page session. Existing unclassified imports are retained in Performance music and may be moved without breaking slide links. Music volume, transition duration, repeat preference and selected public output are saved locally; a saved output may need reconnecting or reselecting. Playback never automatically starts after a reload. Browser autoplay policies, background tab throttling, short or unplayable recordings and hardware disconnection can affect transitions; test actual playback on the operator computer. The soundboard uses imported recordings; no synthesized sound effects. CC0 sources are linked in the UI. Slides may keep current music, switch tracks with a fade, or fade to silence. Arrow keys / Escape control presentation. Test wireless screen mirroring separately.
6. Start and finish activities manually. Reorder upcoming events by drag or buttons; log actual times and active duration. Seed times are proposals, not fixed schedule. Export the log before reset.
7. Audience observer sends feedback and gets explicit acknowledgement; no signal advances the schedule.

## Current limitations

This is a peer-hosted first implementation, not a server-authenticated service. The fixed PIN is only a local convenience lock. The random invitation is separate and must be kept private. The operator is the message relay; messages are not end-to-end encrypted against the host. Four chat rooms are defined; only members see their room in the normal interface. The operator's current session, approved device tokens and message history are saved locally for recovery for up to 24 hours. An explicit session end removes the recovery record. Reconnect approved devices using the same profile and browser. Private history is stored on the operator computer, not uploaded. The operational event log is persisted on the operator browser. No database migration or paid service. The PeerJS signaling service and network connectivity are external dependencies. No guarantee of NAT traversal, screen-lock behavior or delivery if the operator is offline. Optional background Web Push uses a Netlify function and deploy-scoped storage for per-session VAPID keys. The operator must enable it, and each approved recipient opts in. Push payloads are generic notices, not private message text. Optional recorded in-app alert audio requires headphone confirmation. Actual locked-screen delivery must be tested on devices. If the function is unavailable, live messaging still works. Home Screen installation depends on device/browser. No sound effect files or copyrighted music bundled. No automatic physical camera bitrate improvement is promised; the UI requests 720p or 1080p. Hierarchy terminal retains the name/badge role lookup without generated sounds. The old source remains available. Old countdown/provisions are not rendered. Separate device testing required.

## Development

npm install
npm run build
node --test tests/*.test.js

Before release verify actual two performer devices, a guest camera device, operator talkback output, public audio and wireless TV. Do not rely on successful compilation alone.
