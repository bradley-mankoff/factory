---
name: record-demo
description: Make a demo of a Bead's change for the Human to judge, by running the project and taking screenshots at the size he uses it at. The demo is a slideshow he turns himself, each before next to its after, or a short video where the Bead's demo section asks for one. Use in a Workflow's demo node before a Human gate, or when a Project Manager needs a demo of a pull request that has none.
---

The Human judges each new piece from a phone without running anything. He turns a slideshow of screenshots at his own pace and judges whether it looks and feels right. Errors are never a matter of taste: they are defects, and this skill's checks fail on them so that they never reach him.

## What to show

Show only what the Bead names under `## What the demo shows`, in its **Slides** line, and no slide without a reason to look at it. Each caption says what he is looking at and what to look for. A before and its after follow each other, taken with the same data and the same steps, so one tap flips between them.

Show the real product only, as it runs without your script's help. Never stage an error by hand: he reads any error on screen as a fault (2026-10-18). Never make up a status, a message or an add-on: he once had to ask what an invented "watcher ready" was (2026-12-11). When the demo needs a state that another add-on makes, use that add-on or leave the state out.

Where an older Bead has no Slides line, show the piece it added, as a person would meet it.

## Before and after

**After** is the product run from this Run's worktree. **Before** is the product at the commit the Run started from, which `git merge-base <base branch> HEAD` names in this worktree; a Run's prompt names the base branch. Run it from a throwaway clone (`git clone <this worktree> /tmp/<your demo folder>/before`, then check out that commit there), with the same data and the same steps as after. When nothing stood there before, such as a screen that did not exist, a slide of words says so in place of the picture.

## His own setup, safely copied

Show the product with a copy of the person's own settings and data, so that he recognises it: his own project names, his own list, his own terminal settings. Make the copy in your temporary folder and point the product at it the way its README, `--help` or the Bead says (its own config and data folders, an environment variable, a temporary home). His real files are only read, never written, and the copy is deleted afterwards.

Secrets are never copied into view: leave files holding keys, tokens and credentials out of the copy, or take their values out. For a project that is not only his, or that holds health, money or work data, copy none of his contents: invent them, and let only the layout be his.

## The size

Take each picture at the size he uses the product at: the Factory's status page and Heeler at 375 by 812, a phone held upright; a terminal, a menu bar item or a desktop product in its own shape, at the size his own window is.

## Terminal programs

pi and herdr are terminal programs: do not squeeze one into a phone's shape, and do not invent a way of filming one. `<this folder>/terminal-shot` stands beside this file: it runs the program in a terminal of a given size with no window, sends it keys between shots, and writes each shot as a PNG drawn by xterm.js in headless Chrome with the font, size and colours of his own Ghostty config, or Ghostty's defaults where there is none:

```bash
<this folder>/terminal-shot --size <columns>x<rows> --shot <your folder>/before.png --keys 'hello\r' --shot <your folder>/after.png -- <the command>
```

In `--keys`, `\r` sends Enter, `\e` sends Escape and `\x03` sends Ctrl-C, as the tool's own `--help` lists; `--wait <seconds>` before a shot waits out a screen that is slow to draw. Use the pictures as the slides' pictures, before and after alike. A web page needs no such tool: step 2's Playwright script is already the way.

The tool strikes every `HERDR_*` variable from the filmed program, so a filmed pi cannot report to his running herdr server or pane. Put `env HOME=<your copy> PI_CODING_AGENT_DIR=<your copy>` on the filmed command after `--`, and clear the `PI_*` variables naming the Run's own pi there too, or the picture shows that pi and its paths, not his. To film herdr itself, start a server of your own first (`herdr --session <a name you made> server`, with `HERDR_SOCKET_PATH` at its socket, under a temporary home) and run the client with `env HERDR_SOCKET_PATH=<that socket>`; never film herdr against the live server.

## How

Create one fresh temporary folder under `/tmp` for this demo and keep its exact path: everything you make goes in it.

1. **Start the app from this worktree**, in the background, on a port nobody else uses (try 8700 to 8799 until one is free), against the copy from above. Use the project's own start command, as its README, `--help` or the Bead says. Wait until the port answers.
2. **Write a Playwright script** in your temporary folder, as a CommonJS module (`demo.cjs`, because an ES module's `import` ignores NODE_PATH), and run it with `NODE_PATH=~/.local/share/factory/demo/node_modules node demo.cjs`, for before and for after alike. It requires `chromium` from `playwright-core`, launches the Human's installed Chrome without a window, drives the product the way a person would (`page.click`, `page.fill` with `{ delay: 60 }` so typing shows; never by calling the page's code), and screenshots each state the Slides line names, at the product's size:

   ```js
   const { chromium } = require('playwright-core');
   (async () => {
     const browser = await chromium.launch({ channel: 'chrome', headless: true });
     const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
     const page = await context.newPage();
     // Any error the app shows or throws fails the demo: errors are defects, not something to show.
     const errors = [];
     page.on('pageerror', e => errors.push(`page error: ${e.message}`));
     page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
     page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
     // ... the steps a person takes ...
     await page.screenshot({ path: '<your folder>/after.png' });
     await browser.close();
     if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
   })();
   ```

   Also fail the script when error text appears on the page (`await page.getByText(/error/i).count()`), since a page can show an error with a normal status. When the script fails because of the app, not the script, the change is broken: say what failed and save no slideshow. When the change has no screen of its own, such as a new command, show it working in the page or output it affects, taken the same way.
3. **Take the before pictures** from the throwaway clone, with a fresh copy of the same data, exactly as in steps 1 and 2.
4. **Build the slideshow** with `slideshow`, a program in the folder of this file, written `<this folder>` below. Write one JSON spec in your temporary folder; image paths are read from the folder that holds it. Its `bead` is the Bead's id, and you run `slideshow` in this worktree. Its `where`, `now` and `judge` are the sentences `<this folder>/../../bin/demo-lines <bead id>` prints, run in this worktree: one line with the three in that order, split and otherwise unchanged. For an older Bead it prints the title and one question: the title is `where`, the question is `judge`, and `now` is the difference the Bead describes. Then come the slides in order, each with its caption and, where it is one, its mark as before or after:

   ```json
   {
     "bead": "<bead id>",
     "where": "The bottom line of pi, on your Mac.",
     "now": "It names the sign-in your next message will use.",
     "judge": "Is that the right amount of text in that corner?",
     "slides": [
       { "image": "before.png", "caption": "A new pane before its first message.", "mark": "before" },
       { "image": "after.png", "caption": "The same pane after an answer.", "mark": "after" },
       { "text": "Nothing stood here before.", "caption": "Before this piece there was no such pane.", "mark": "before" }
     ]
   }
   ```

   Then build the one HTML file that holds everything:

   ```bash
   <this folder>/slideshow <spec.json> <the output path under 'Where it goes'>
   ```
5. **Look at every picture as the Human will see it.** Write the finished slideshow's pictures back out as files, and read each one:

   ```bash
   <this folder>/slideshow --extract <the slideshow> <a folder you made>
   ```

   Every picture must show the change working and looking finished. These fail the check, even when the code meant them: made-up or staged content (an invented status, message, conversation or note), an error message, a raw error page, a blank screen, a wrong state, text that runs past its box or overlaps other text, content cut off at the edge, internal names or ids on screen (ticket ids, node ids, names with underscores; his own real project names are no internal names), and controls that exist only for testing. Contents invented as "His own setup, safely copied" asks are no fault; an invented state of the product, one it does not have, always is. When the script caused it, fix the script and take the pictures again. When the app itself is broken, make no slideshow: report the defect and the picture that shows it, so the Run ends without landing and its Epic Owner decides the rework, instead of asking the Human. After three failed tries, report what went wrong instead of a slideshow.
6. **Remove what you made for this demo, whatever happened**, once the slideshow is saved or you have decided to save none: each data copy, the throwaway clone, the screenshots, the extracted pictures, the spec and your temporary folders, each by its exact path. Stop only a process you started, by the id you got when you started it; if you no longer have the id, leave the process alone and say so. Never run `rm -rf` on a folder you did not create, and `$FACTORY_DEMOS` is one of those: the saved slideshow stays there. If you no longer know a path exactly, leave what is there and say so rather than deleting by a pattern or a name derived from a setting.

## Form: video

Where the Bead's demo section says **Form: video**, record a video instead of building a slideshow, by the same driving and the same checks, 5 to 30 seconds long after trimming: in step 2's script, give the context `recordVideo: { dir: VIDEO_DIR, size: <the product's size> }`, pause about 1.5 s after each visible result, and close the context so the recording is written. Then cut the idle stretches and convert to MP4 with `<this folder>/trim-idle <the .webm> <output .mp4>`, make contact sheets of the whole video (`ffmpeg -v error -y -i <mp4> -vf "fps=4,scale=240:-1,tile=4x6" sheet-%02d.png`), and look at every frame of every sheet against step 5's list before saving it. Cleanup is step 6's, with the recording, trimmed passes and sheets removed by exact path and the saved MP4 left in place.

## Where it goes

Save the slideshow at the path the Workflow gives (in a Run, `$FACTORY_DEMOS/$WORKFLOW_ID.html`); a video-form Bead's MP4 goes beside it as `$WORKFLOW_ID.mp4`. Its private link is what the Human taps to open it. Keep pictures at the product's size, so the file the Human opens stays light, and a video under 16 MB.
