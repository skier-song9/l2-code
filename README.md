<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="L2-code icon" />
</p>

<h1 align="center">L2-code</h1>

<p align="center">A personal workbench for running many coding-agent sessions side by side.</p>

> **Unofficial fork.** L2-code is an unofficial fork based on the T3 Code source code
> ([pingdotgg/t3code](https://github.com/pingdotgg/t3code)). It is not affiliated with,
> endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and the T3 marks are trademarks of
> T3 Tools, Inc.; see [TRADEMARK.md](./TRADEMARK.md).

## What L2-code adds

- **Logical projects.** A project groups sub-projects (folders, repositories, sessions) into one
  logical unit. Projects are one level deep and each sub-project belongs to exactly one project.
  A project rail on the left filters the session list, and sessions drag onto a project to move.
- **Waiting on you.** A right column lists the sessions waiting on your answer, grouped by
  project, above Claude and Codex usage bars.
- **Session board.** The center of the window is a board of chat sessions laid out like cmux or
  iTerm: drag a session from the list or a pane header onto a pane's side to split it, or onto
  its middle to swap; drag the dividers to resize. A pane's maximize shows that session alone,
  and its close takes it off the board without ending the session.

The web app is the surface L2-code changes. The desktop and mobile apps still build from the
upstream code with the L2 icon.

## Running it

Development follows upstream: see [docs/operations/00_development.md](./docs/operations/00_development.md).

```sh
vp i
vp run dev
```

## 한국어 요약

L2-code는 T3 Code 소스를 바탕으로 한 비공식 포크입니다(T3 Tools, Inc.와 무관). 여러 코딩
에이전트 세션을 한 화면에서 다루기 위한 개인 작업 도구로, 논리적 프로젝트 묶음, 나를 기다리는
세션 알림칸, cmux식 세션 배치판을 더했습니다.

## License

[MIT](./LICENSE). The original copyright of T3 Tools, Inc. is kept as the license requires. The
license covers the source code only, not the T3 trademarks ([TRADEMARK.md](./TRADEMARK.md)).
