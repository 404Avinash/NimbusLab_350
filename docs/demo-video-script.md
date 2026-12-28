# NimbusLab demo video: script

Length: about 2 minutes 25 seconds, 1280×720. The file is `nimbuslab-demo.mp4`: a title card (4 s), the screen walkthrough (about 135 s), and an evaluator credentials card (6 s). The recording comes from `docs/demo/record-demo.mjs`, which drives headless Chrome against the local app.

## Setup

1. `npm install`, then set `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `DEMO_PASSWORD` (see README). Run `npm start`.
2. `DEMO_PASSWORD=… npm run seed:demo`.
3. `BASE_URL=http://localhost:3000 ADMIN_EMAIL=… ADMIN_PASSWORD=… node docs/demo/record-demo.mjs out.mp4`. It needs `puppeteer-core` and `ffmpeg` and a Chrome binary, set with `CHROME_PATH`.
4. Put the title card (NimbusLab, name, roll number) in front of the output, and a credentials card after it, with ffmpeg. The credentials card is a placeholder until the evaluator password is given.

The recorder stretches every pause by `SLOW` (default 2.5) so the walkthrough lasts about two and a half minutes.

## Scenes

| Time (approx.) | Scene | Narration | On screen |
|---|---|---|---|
| 0:00–0:04 | Title | "NimbusLab: a simulated IaaS console. Avinash Jha, roll number 2500320100350." | Title card |
| 0:04–0:30 | Login and homepage motion | "Sign in to a console where lab tenants place VMs on four physical hosts." | Sign-in card, drifting leaves, host load bars, then login as the admin |
| 0:30–0:50 | Overview and placement flow | "The overview shows the placement flow. Each VM lands on a host that has room." | Placement flow graphic, live capacity tiles, ticker |
| 0:50–1:05 | Create a VM | "Create a VM. Placement follows the active policy." | VM form, then a new running VM in the table |
| 1:05–1:17 | Hosts | "The Hosts page shows capacity per host and the placement policy, Best-Fit or First-Fit." | Host cards, policy toggle |
| 1:17–1:30 | Live migration | "Migration moves a running VM to another host. The bill does not change." | Migrate dialog, target host, confirmation |
| 1:30–1:58 | Insights | "Insights: a 24-hour utilisation heatmap, a consolidation preview that powers off empty hosts, and an auto-scaling group that adds a VM above its CPU threshold." | Heatmap, consolidate dialog, group evaluate toast |
| 1:58–2:08 | Metering | "Metering bills only running periods, from the event log." | Bill for one tenant, per-VM lines |
| 2:08–2:19 | Audit trail | "Every start, stop, migration and termination is recorded in the audit trail." | Event list with filters |
| 2:19–2:25 | Evaluator credentials | "Evaluator access: the live site and its logins." | Placeholder card until the evaluator password is given |

Times are approximate, from the recorded run. Exact scene boundaries shift with the pause length.

## What the video does not show

- **The live site.** The recording uses the local app at `localhost:3000`. This environment's network proxy blocks `nimbuslab-4oz4.onrender.com`, so no shot is from the deployed site. Re-record with `BASE_URL` set to the live URL once the host is reachable.
- **Real cold starts.** Render Free may sleep, so the first load can be slow on the live site. The local recording has no such delay.
- **Sample activity.** The walkthrough leaves the "Sample activity" simulator off. Turning it on would change real resources, so it is not part of the recording.
- **Narration and music.** The video has no voice-over or music track. The narration column is the text to read over it.
