# ADR 011: One agent and a program for each Epic, in place of two agents

Status: agreed by the Human on 2026-12-26, tried in four Epics from 2026-12-27 to 2026-12-30, and settled on 2026-12-30 on Epic fac-as77.189. The trial's notes are on fac-as77.189.1 and fac-as77.189.2.

## What was wrong

Each Epic had two agents. One planned it and answered for it; the other only started its builds and reported how they ended. The second decided nothing: nearly all it did was a fixed series of commands — take the next piece that waits for nothing, start its build, clear away the finished one, say when all were done.

In the seven days to 2026-12-26 the starting agents of this Mac held 82 conversations and read 776 million tokens. Every question a build raised passed through one of them on its way to the planning agent, who answered with a command for it to type. The Human saw two agents for each Epic where one decides.

## Decision

1. **One agent for each Epic.** The agent that plans an Epic plans it, answers for it from the grilling to the landing, and has it built by the program (`factory build <epic id>`). It takes the name Epic Manager, and `em <epic id>` opens it, so the Factory has a GM, Project Managers and Epic Managers.
2. **A small plain Python program does the routine case.** When a build ends well it starts the next piece that is ready, and when no piece is left it starts the final review. It starts nothing while a build or the final review of that Epic is going or waiting, so one piece of an Epic builds at a time; pieces of different Epics go on side by side. Stopping the building with `factory build <epic id> --stop` takes a waiting start back and starts nothing more; a build already going runs on.
3. **The Epic Manager is woken only for what needs judgment**: work still refused after a build's own rounds, a second failure of the same build, the Human's no to a demo, a refused landing, a landing whose piece has steps left, a changed git setting, a start that Archon refused, or steps for an agent's hand. A build that failed for a machine or a check, and not on a refusal, is resumed once by the program. A build that landed and closed its piece, and a demo waiting for the Human's yes, send it nothing.
4. **A demo goes from the Run to the Human.** No agent looks through it in between.
5. **A look every two minutes catches a missed ending or a restart**, and calls the program for each Epic being built. An Epic being built with nothing going, nothing waiting and nothing ready is a fault the watchdog records.

## What the trial showed

Four Epics were built by their planning agents alone: fac-as77.185, fac-as77.202 and fac-as77.183 in this project, and runbar-bjj.11 in another. Once a planning agent had taken over, it started every build by hand; in fac-as77.185 that was after its first Run, started under the starting agent's name. All four landed. No planning agent that was asked missed the starting agent, and nothing was slower for its absence: the waiting was for the Run queue, about 3 hours in fac-as77.202 and about 8 hours in fac-as77.183. The first final review withheld approval in three of the four trial Epics and in three of four Epics with a starting agent, so the trial showed no difference in quality, in so few Epics.

Starting builds by hand woke the planning agent for routine. In fac-as77.185, fac-as77.202 and fac-as77.183, 46 of the 100 times a Notice woke it said only that a build had started or landed, against 4 of 82 in four Epics with a starting agent; each time it also wrote the Human a message. The planning agent runs on a costly model, so this costs: at list prices the planning agents of the four trial Epics cost about $1.48 for each build ($38.59 for 26 builds), against about $1.00 for each build ($49.09 for 49 builds) in the four with a starting agent, whose own calls came to about one cent a build. Of the 122 times a trial planning agent was woken, 65 — $15.35 of the $38.59 — were for a build that began, a piece that landed, a demo to look at, or the Human's yes to one.

An agent with its hands on the work also began to write code. In fac-as77.183 the planning agent made nine small commits by hand, mostly from review notes; the final review found a fault one of them had brought in, and the repair of another finding, also by hand, missed one path and cost another final review. In runbar-bjj.11 a review note passed over cost a final review too. And two pieces built side by side changed the same seven files, so one build was thrown away and the two were joined by hand.

## What was passed over

- **Keeping the two agents.** The starting agent's duties are already written down and nearly all are fixed commands. Keeping it keeps the relay of every question, its conversations and tokens, and two agents seen where one decides, to save about one cent a build.
- **The planning agent starting builds by hand for good.** The trial shows it works, but routine wakes the costly agent and sends the Human a message each time, and the hands-on agent began committing code that no review had judged. A program takes the routine without waking anyone; what needs judgment stays with the agent that plans the Epic.

## What it costs

The program must be built, tested and kept true as Beads and Archon change, and it must remember what nothing else remembers: which Epics are being built, which failures to start were already told, and that a final review was asked for. One piece of an Epic at a time is slower than building its pieces side by side, but the trial's side-by-side pieces clashed. A demo reaches the Human unchecked, so if demos get worse the demo role gets a stronger model.

## What to reconsider

When the first Epic built this way has landed, read it from its first piece to its final review, count what woke its agent and what that cost, and write the numbers beside the trial's. If routine still wakes the agent, or an Epic stands still unnoticed, the program and the look have missed a duty, and they are mended there.
