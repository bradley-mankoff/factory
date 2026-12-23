---
name: record-demo
description: Record a short video of a Bead's change working, by running the project from the Run's worktree and driving it in Chrome with Playwright, then cut the idle stretches so the Human can judge taste and fit from a phone. Use in a Workflow's demo node before a Human gate, or when a Project Manager needs a demo of a pull request that has none.
---

The Human watches each project being built piece by piece, and checks each piece's taste and fit from the pane without running anything, so a Human gate needs a video of the new piece working, not just a pull request. Errors are never a matter of taste: they are defects in every project, and this skill's script fails on them so they never reach the Human. This skill makes that video. Bead, Run, Human gate and Project Manager mean what the Factory's glossary says.

## What to show

Read the Bead and the pull request's diff. A Bead carrying `demo` names what its demo shows under `## What the demo shows` in its description; show what that section names. Show the piece the Bead added, as a person would meet it: start from the state before the change matters (an empty list, a blank form), then do each thing the Bead promises and let each result stay on screen. Stay on the paths a person takes by clicking and typing on the page. Do not stage an error by sending a request by hand or naming an item that is not there: the Human reads any error on screen as a bug (a staged "error: no item 9" was rejected twice as one, 2026-10-18). Show only the real product, as it runs without the demo script's help. Never stage made-up content a person would not see from the real product: no invented status, message, conversation or note, and no imaginary add-on shown in the footer or anywhere else to stand in for another add-on's status (a made-up 'watcher ready' status from an imaginary add-on was read on 2026-12-11 as something newly installed, and the Human had to ask what it meant). When the state the demo needs comes from another add-on, use a real add-on that produces that state, or leave that state out of the demo. Leave out everything the Bead did not touch. A good demo runs 5 to 30 seconds after trimming.

## How

1. **Start the app from this worktree**, in the background, on a port nobody else uses (try 8700 to 8799 until one is free), with its data in a fresh temporary folder you create for this demo, whose exact path you keep, so the demo starts clean and never touches the Human's real data. Use the project's own start command, as its README, `--help` or the Bead says. Wait until the port answers.
2. **Write a Playwright script** in a fresh temporary folder you create for this demo, whose exact path you keep, as an ES module (`demo.mjs`), and run it with `NODE_PATH=~/.local/share/factory/demo/node_modules node demo.mjs`. It imports `chromium` from `playwright-core` and launches the Human's installed Chrome:

   ```js
   import { chromium } from 'playwright-core';
   const browser = await chromium.launch({ channel: 'chrome', headless: true });
   const context = await browser.newContext({
     viewport: { width: 375, height: 812 },
     recordVideo: { dir: VIDEO_DIR, size: { width: 375, height: 812 } },
   });
   const page = await context.newPage();
   // Any error the app shows or throws fails the demo: errors are defects, not something to show.
   const errors = [];
   page.on('pageerror', e => errors.push(`page error: ${e.message}`));
   page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
   page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
   // ... the steps, with a pause of about 1.5 s after each visible result ...
   await context.close();          // the video is written on close
   console.log(await page.video().path());
   await browser.close();
   if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
   ```

   The script above is the phone pass. Record it first, at 375 by 812, a phone held upright at iPhone 13 mini size: the phone pass always comes first and carries the demo, whatever the page is for. When the Bead's change is a page a person also opens on a laptop, record one short second pass after the phone pass in its own context, with `viewport: { width: 1280, height: 800 }` and `recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 800 } }`, showing only what the wider screen adds, so the saved demo ends with the laptop pass. A page nobody opens on a laptop gets no second pass.

   Also fail the script when error text appears on the page (`await page.getByText(/error/i).count()`), since a page can show an error with a normal status. When the script fails because of the app, not the script, the change is broken: say what failed and save no video.

   Click and type the way a person would (`page.click`, `page.fill` with `{ delay: 60 }` so typing shows), not by calling the page's code. When the change has no screen of its own, such as a new command, show it working in the page or output it affects.
3. **Stop the app** and remove its temporary data folder, whatever happened. Remove only that folder, by the exact path you kept in step 1. Leave everything else you made for this demo where it is until the final cleanup in step 6: step 4 still needs the recording (.webm) to trim it, and step 5 still needs the MP4 it makes, so do not remove the recording, the MP4 or the contact sheets yet.
4. **Cut the idle stretches** and convert to MP4: `~/.local/share/factory/demo/trim-idle <the .webm> <output .mp4>`. It keeps the first 1.5 seconds of every still stretch and prints the result's length in seconds. When there is a laptop second pass, trim its recording the same way, then join the trimmed phone pass and laptop pass into the saved MP4 with ffmpeg's concat filter, keeping the joined video phone-shaped. Leave the phone pass at its native size — the 374 by 812 that trim-idle gives it, rounding the odd 375 width down to an even 374 — and scale the laptop pass down to fit inside that frame, keeping its aspect ratio, then pad it to the phone frame, so neither pass is stretched and the phone pass is never padded out to a wide common size. Phone first and laptop last, so the one saved video ends with the laptop pass:

   ```bash
   ffmpeg -i <phone-pass.mp4> -i <laptop-pass.mp4> -filter_complex "[0:v]setsar=1[v0];[1:v]scale=374:-2,pad=374:812:(374-iw)/2:(812-ih)/2,setsar=1[v1];[v0][v1]concat=n=2:v=1:a=0[v]" -map "[v]" -c:v libx264 -pix_fmt yuv420p <output .mp4>
   ```

5. **Check it as the Human will see it.** Make contact sheets of the whole video, four frames a second, 24 frames to a sheet, and look at every frame of every sheet. Scale the frames 240 wide, which suits both passes now that the joined video is phone-shaped: every frame fills the same tall, narrow picture, so 240 wide checks the laptop pass at the same scale as the phone pass:

   ```bash
   ffmpeg -v error -y -i <mp4> -vf "fps=4,scale=240:-1,tile=4x6" sheet-%02d.png
   ```

   Every frame must show the change working and looking finished. These fail the check, even when the code meant them: made-up or staged content (an invented status, message, conversation or note), an error message, a raw error page, a blank screen, a wrong state, text that runs past its box or overlaps other text, content cut off at the edge, internal names or ids on screen (ticket ids, node ids, names with underscores), and controls that exist only for testing. When the script caused it, fix the script and record again. When the app itself is broken, do not save a video: report the defect and the frame that shows it, so the Run ends without landing and its Epic Owner decides the rework — its Project Manager when this Epic has no Owner — instead of asking the Human. After three failed tries, report what went wrong instead of a video.
6. **Remove what you made for this demo, whatever happened.** Do this after step 5, once the video is saved, or once you have decided to save no video and report the failure instead. Remove only the files you made, by exact path: the recording or recordings (.webm), any trimmed pass MP4 the saved video was joined from, the contact sheets, and the temporary folder you created in step 2, each by its exact path. Leave the saved MP4 at the path named under 'Where it goes' below: it is the video the Human watches, not a temporary file. Never run `rm -rf` on a folder you did not create, and never treat `$FACTORY_DEMOS` as a folder to clear: you did not create it, and it only names where the saved video goes. If you no longer know a path exactly, leave what is there and say so rather than deleting by a pattern or a name derived from a setting.

## Where it goes

Save the MP4 at the path the Workflow gives (in a Run, `$FACTORY_DEMOS/$WORKFLOW_ID.mp4`). Its private link is what the Human taps to play it. Keep it under 16 MB; at this size a demo is usually well under 1 MB.
