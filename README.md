# Darta

Darta is a static, installable dart-scoring app. GitHub Actions publishes the app to GitHub Pages after every push to `main`.

Choose Dark or Light from the app header. The selection is saved on the device; Light uses a dartboard-green interface accent while Dark keeps the red accent.

Choose **170**, **301**, **501**, or **Checkout-Trainer** from the single Spielmodus bar. The Checkout-Trainer replaces the former free-play shortcut; its optional bot setting appears in the same panel.

Completed X01 legs keep separate local profiles for human players, matched by normalized name. Statistics include legs won, darts, averages, highest checkout, and a per-leg 3-dart-average trend. Data stays in the browser; older aggregate totals are preserved, while individual trend points are recorded from this version onward. Bot throws and Checkout-Trainer attempts are not included; human X01 results against a bot are.

## Pages deployment

GitHub Pages is configured to use GitHub Actions (**Settings → Pages → Build and deployment → Source**). The workflow publishes the static app and reports its URL in the `github-pages` deployment environment.

The expected public app URL is <https://benz123-a11y.github.io/darta/>.

## Install on Android

1. Open the app URL in Chrome on Android.
2. Use Chrome's menu and select **Install app** or **Add to Home screen**.
3. Launch Darta from the new home-screen icon.

GitHub Pages serves the app over HTTPS, which is required for installation, the camera, and the service worker. Game progress and statistics stay in that browser on that device.

## Camera alignment

On first camera use, Darta tries to find the dartboard locally in the camera image. It looks for the red and green double and treble rings, fits an ellipse to the outer double ring, uses the bull as the true centre and turns the board until the dark and light segments line up with 20 at the top. This works from a slightly angled view as well (tested up to about 45° from the side and 35° from above or below, within a few millimetres on the board). Boards without clear red and green rings fall back to the older front-facing circle search. If neither finds the board confidently, a dialog explains how to reposition the phone and offers another attempt or the existing four-point manual calibration. No camera images are uploaded. The whole board must be in the picture, and the phone should not be tilted by more than about 15°; glare, heavy occlusion or unusual boards may still require manual calibration.

**Automatic re-alignment:** when a calibration is accepted (automatic or manual), Darta stores a small greyscale reference picture of the board and picks about 30 distinctive spots in it (wires, ring edges, numbers). While the camera runs – every 0.7 s when the picture is still, and before every detected dart or “darts pulled” event – it finds these spots again (coarse search first, then each spot to a fraction of a pixel) and fits an affine mapping through them, ignoring spots covered by darts or a hand. If the phone has moved by more than about 1 mm on the board, the four calibration points are moved with it, the grid sits on the board again and the dart detector relearns its background; the event that the movement caused is not scored. A tap on the screen shortly before or during a movement is treated as the phone being touched, never as a dart or as pulled darts. Small shifts found by the periodic check are only applied once a second picture confirms them. Positions are always measured against the original reference, so no error accumulates. If the board cannot be found again (e.g. the phone was knocked far away), darts are not scored and the full board search is repeated every few seconds; on start-up with a saved calibration the same check runs once, so a phone placed slightly differently is corrected right away. The reference is stored in the browser together with the calibration.

**Difficult light and wrong zoom:** if the normal colour limits do not find the board, the search also tries paler colours, brightened dark pictures and a white balance for lamp light (with a stricter check of the board pattern). The initial search runs for up to 30 s, zooms out if the remembered zoom cuts the board off, and says when the picture is too dark. The microphone permission is requested only after the board is aligned.

**Camera restart:** phones often stop the camera while the app is in the background. If no new picture arrives for about 2.5 s, Darta reopens the camera, restores the zoom and checks the alignment. If the board is lost (phone moved a lot), scoring pauses, the current visit is kept and the board is searched again every 1.2 s; a new position counts once two pictures agree.

**Zoom:** if the camera supports it (`zoom` in the track capabilities, e.g. Chrome on Android), − / + / *Auto* buttons appear at the bottom of the camera view. Real camera zoom crops on the full sensor (or switches to a tele lens), so the board gets more pixels than a crop of the 1080p picture. *Auto* zooms in as far as the board including the number ring still fits into the picture; a board far from the centre limits this, and the app says so. When the zoom changes, calibration and tracking reference are scaled about the image centre, then re-aligned with the tracker (a lens switch shifts the picture slightly) or, if that fails, by a full board search. An automatic calibration is measured again at the new zoom, which is about twice as precise at 2× (simulated: 2.2 mm → 1.0 mm). The zoom level is stored and restored on the next start together with the calibration.

`tests/board-render.js` renders dartboards (and 3D darts) from different camera angles for the automatic tests.

### Dart detection

`dart-detect.js` compares each camera frame with a background image of the board, entirely on the device:

- colour difference instead of grey values, with a threshold that adapts to the camera noise and an exposure correction, so dark barrels on black segments and auto-exposure changes are handled;
- a dart is evaluated once the picture is still again – also when it lands without visible wobble;
- shadows (only darker, same colour) are ignored, so a shadow below the dart is not taken for the tip;
- the camera position is computed from the calibration, which tells the app in which direction a dart points away from its tip; parts of a dart that fall apart in the image (e.g. a black shaft on a black segment) are joined along that direction;
- the tip is found by fitting a whole dart (point, barrel, shaft, flight) into the change, using the camera position; the flight and shaft fix the axis, then the visible end along that axis gives the tip. Other positions that fit almost as well mark the dart as unsure (“?”);
- every pixel's normal unrest is learned, and a change only counts when it is locally concentrated, stays in the same place and has the size of a dart, so grainy pictures at high zoom do not trigger throws; five still frames are averaged before a dart is evaluated;
- a hand pulling the darts is recognised as a large change and finishes the turn.
- only the area around the board is processed, at full camera resolution (the app asks for 1920×1080), so the board can stay small in the picture, e.g. with the phone at the oche about 2.5 m away; the calibration is refined in the same way;
- single noisy pixels are ignored (only changes whose neighbours changed too count), and movement is measured against the normal unrest of the picture, so a noisy camera in evening light does not keep the app in “Bewegung …”.

`tests/throw-sim.js` simulates throws as camera frames (wobble, shadows, exposure changes, normally distributed sensor noise, a hand pulling the darts). In simulated tests about 90 % of throws from random camera positions land in the correct field, with a median error of about 1 mm and no false darts while nothing happens. Remaining errors are mostly throws right on a wire and tightly grouped darts that cover each other. With the phone placed straight in front of the board the flight hides the tip, so an angled position (30–45° from the side or below) works best. In the camera settings, *Erkennung sichtbar machen* shows live what the app sees as a change.

**Correcting darts:** tapping a dart opens a dialog with the likely fields near the detection *and* all fields (Single/Double/Triple selector, 1–20, 25, Bull, miss), so every field can be chosen. A visit that the camera detected stays on screen until the darts are pulled or *Passt so – weiter* is tapped, so it can be corrected in peace; the change caused by pulling the darts is never scored as a throw.

**Training data:** for a later AI-based dart detector the app collects labelled examples on the device (IndexedDB, can be switched off in the camera settings). For every camera-detected dart it stores a JPEG of the analysed board area before and after the throw, the calibration (homography board mm → image pixels), the detected tip and field, and the final field after any correction (`corrected`, `confirmed`, `undone`). Darts entered by hand while the camera runs are stored too (`source`: `keys`, `board`, `tap`; board/tap with the exact position) – they show what the camera missed. *Exportieren (ZIP)* downloads everything as `samples.jsonl` + `images/` + `README.txt` for training on a computer.

**Checking darts:** a detected dart whose tip lies within a few millimetres of a wire (at least 2.5 mm, more when the board is small in the picture) is marked with a yellow “?”. Every dart of the running turn – and of the just finished turn while it is still shown – can be tapped to correct it; the dialog offers the fields around the wire first and then single, double and treble of the number and its two neighbours, 25, Bull and miss. If a finished turn contains an unsure dart, the app does not move on automatically but waits until the dart is corrected, *Passt so – weiter* is tapped or the darts are pulled. The turn is recounted with the corrected dart, including busts and finishes.

**Testaufnahme:** in the camera settings the app can record 20 seconds of the raw camera picture (no overlay) as a video; the calibration is stored in the file name (`darta-test_<width>x<height>_cal_<x_y>__…`). `node tests/analyze-recording.js <video> [--sens 5] [--dump folder]` runs exactly the app's detection on such a recording (needs `ffmpeg`) and prints, frame by frame, noise, threshold, movement and every detected dart – so detection can be checked and tuned against real throws.

### Announcing darts by voice

After the last dart of a visit was detected, the app listens (Web Speech API, German) for an announcement such as “12, 5, Doppel 18”. `voice.js` turns the text into darts and matches them with the darts the camera saw: wrong fields are corrected, missed darts are added, and the stored training samples get the announced label (`voice: true`). Numbers that run together (“125”) are split using the camera result; if more than one reading remains, the app asks instead of guessing. After an 8 s pause with fewer than three darts it listens once as well, and the microphone button starts it at any time. After an announcement the app keeps listening for a closing phrase (“passt so”, “stimmt”, “fertig”, “weiter”) and then ends the visit, so the phone need not be touched; it can also directly follow the darts. Until the darts are pulled, changes on the board are not scored for the next player. Further commands: “nein”/“nochmal”, “zurück”. It can be switched off in the camera settings. **Personal voice:** the browser recogniser cannot be trained, so *Stimme anlernen* lets the player read nine lines covering every number and the closing phrase and stores what the recogniser makes of them (`darta-voice` in local storage, e.g. “Grippe” → “Triple”). During play the app keeps learning when an announcement was not understood and is then repeated or chosen; such a word counts after it occurred twice. A clearly heard different number is never redefined. Speech recognition usually needs an internet connection (Chrome sends the audio to Google); without it the camera keeps working as before.

### Ready signal

A visit starts only when the board is aligned, the detector has learned the background and the picture has been calm for about a second. The camera view then gets a green frame, the status reads “Jetzt werfen” and the app says the remaining score once per visit (“You require 185”; German or off in the camera settings). After the board was lost or the camera restarted, it is announced again.

### Dart and shadow

With a single lamp every dart throws a long shadow. Dart and shadow form a “V” whose corner is the tip, while a dark barrel in front of a light segment looks almost like a shadow itself. `fitWithShadow` therefore fits both lines together. The direction of the lamp is learned from clear throws and kept in the camera settings (`light`). Without a clear shadow the plain dart model is used as before.

### Small camera shifts

When a dart hits, the phone or board often moves by a pixel or two, which makes every wire look like a change. The new picture is therefore registered to the background (`register`, affine) before comparing. If the board tracker also reports a small move, the dart still counts, measured in the previous alignment; before, it was discarded.

## App updates

The service worker downloads each complete app version before activating it. It does not force an open app to reload: an update waits until existing app windows close, then removes only older `darta-` caches. The current game remains in browser storage after each action and resumes when the updated app is opened again. No manual cache clearing is needed.

## Training against a bot

For **170**, **301**, and **501**, enable **Gegen Bot spielen** in the Spielmodus panel, then select the bot's difficulty from 1 to 10 in the player list. The bot aims at treble 20 while scoring and follows a legal checkout plan when one is available. The listed percentages are the chance to hit that exact aimed dart; a miss becomes a single in the aimed or adjacent sector, or a zero.

In the Checkout-Trainer, enable **Gegen Bot spielen**. You and the bot alternate attempts at the same randomly selected Double-Out checkout, with up to three darts per visit, until one of you finishes it. The same difficulty levels control the bot's checkout accuracy.

| Difficulty | Scoring target | Checkout target |
|---:|---:|---:|
| 1 | 15% | 8% |
| 2 | 22% | 15% |
| 3 | 29% | 22% |
| 4 | 36% | 30% |
| 5 | 43% | 39% |
| 6 | 50% | 49% |
| 7 | 57% | 60% |
| 8 | 64% | 70% |
| 9 | 71% | 78% |
| 10 | 78% | 85% |

Every bot dart is entered through the same game rules as a human dart. Bot performance is not included in personal statistics.
