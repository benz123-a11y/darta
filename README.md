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

On first camera use, Darta tries to find a clear, front-facing dartboard locally in the camera image. If it cannot confidently detect the board, a dialog explains how to reposition the phone and offers another attempt or the existing four-point manual calibration. No camera images are uploaded. Automatic alignment is intended for a complete, steady, well-lit view; angled views, glare, occlusion, or unusual boards may require manual calibration.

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
