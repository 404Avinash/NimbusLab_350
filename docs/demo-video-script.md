# NimbusLab demo video: script

Length: about 58 seconds, 1280×720. The file is `nimbus-demo-final.mp4`, a title card (4 s) followed by the screen walkthrough (54 s). The recording comes from `docs/demo/record-demo.mjs`, which drives headless Chrome against the local app.

## Setup

1. `npm install`, then set `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `DEMO_PASSWORD` (see README). Run `npm start`.
2. `DEMO_PASSWORD=… npm run seed:demo`.
3. `BASE_URL=http://localhost:3000 ADMIN_EMAIL=… ADMIN_PASSWORD=… node docs/demo/record-demo.mjs out.mp4`. It needs `puppeteer-core` and `ffmpeg` and a Chrome binary, set with `CHROME_PATH`.
4. Put a title card (NimbusLab, name, roll number) in front of the output with ffmpeg if the video is to carry one.

## Scenes

| Time (approx.) | Scene | Narration | On screen |
|---|---|---|---|
| 0:00–0:04 | Title | "NimbusLab: a simulated IaaS console. Avinash Jha, roll number 2500320100350." | Title card |
| 0:04–0:16 | Homepage motion | "Sign in to a console where lab tenants place VMs on four physical hosts." | Sign-in card, drifting leaves, host load bars |
| 0:16–0:28 | Overview and placement flow | "The overview shows the placement flow. Each VM lands on a host that has room." | Placement flow graphic, live capacity tiles, ticker |
| 0:28–0:38 | Create a VM | "Create a VM. Placement follows the active policy." | VM form, then a new running VM in the table |
| 0:38–0:46 | Hosts | "The Hosts page shows capacity per host and the placement policy, Best-Fit or First-Fit." | Host cards, policy toggle |
| 0:46–0:53 | Live migration | "Migration moves a running VM to another host. The bill does not change." | Migrate dialog, target host, confirmation |
| 0:53–1:10 | Insights | "Insights: a 24-hour utilisation heatmap, a consolidation preview that powers off empty hosts, and an auto-scaling group that adds a VM above its CPU threshold." | Heatmap, consolidate dialog, group evaluate toast |
| 1:10–1:17 | Metering | "Metering bills only running periods, from the event log." | Bill for one tenant, per-VM lines |
| 1:17–1:24 | Audit trail | "Every start, stop, migration and termination is recorded in the audit trail." | Event list with filters |

## What the video does not show

- **The live site.** The recording uses the local app at `localhost:3000`. This environment's network proxy blocks `nimbuslab-4oz4.onrender.com`, so no shot is from the deployed site. Re-record with `BASE_URL` set to the live URL once the host is reachable.
- **Real cold starts.** Render Free may sleep, so the first load can be slow on the live site. The local recording has no such delay.
- **Sample activity.** The walkthrough leaves the "Sample activity" simulator off. Turning it on would change real resources, so it is not part of the recording.
- **Narration and music.** The video has no voice-over or music track. The narration column is the text to read over it.
