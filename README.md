# Darta

Darta is a static, installable dart-scoring app. GitHub Actions publishes the app to GitHub Pages after every push to `main`.

## First-time Pages setup

The repository does not have a Pages site configured yet. Before the first deployment, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**. The workflow then publishes the static app and reports its URL in the `github-pages` deployment environment.

The expected public app URL is <https://benz123-a11y.github.io/darta/>.

## Install on Android

1. Open the app URL in Chrome on Android.
2. Use Chrome's menu and select **Install app** or **Add to Home screen**.
3. Launch Darta from the new home-screen icon.

GitHub Pages serves the app over HTTPS, which is required for installation, the camera, and the service worker. Game progress and statistics stay in that browser on that device.

## App updates

The service worker downloads each complete app version before activating it. It does not force an open app to reload: an update waits until existing app windows close, then removes only older `darta-` caches. The current game remains in browser storage after each action and resumes when the updated app is opened again. No manual cache clearing is needed.

## Training against a bot

In an X01 game, choose **Bot hinzufügen** and select a difficulty from 1 to 10. The bot aims at treble 20 while scoring and follows a legal checkout plan when one is available. The listed percentages are the chance to hit that exact aimed dart; a miss becomes a single in the aimed or adjacent sector, or a zero.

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
