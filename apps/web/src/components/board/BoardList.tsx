import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { EllipsisIcon, LayoutGridIcon } from "lucide-react";
import { useState } from "react";

import { activeBoard, type Board, boardRefs } from "../../board/board.logic";
import {
  deleteBoard,
  readBoardLayout,
  renameBoard,
  setActiveBoard,
  setBoardFullView,
  useBoards,
} from "../../board/boardStore";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";

function useShowActiveBoard() {
  const navigate = useNavigate();
  return () => {
    setBoardFullView(null);
    const first = boardRefs(readBoardLayout())[0];
    void (first === undefined
      ? navigate({ to: "/board" })
      : navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(first) }));
  };
}

function BoardNameInput(props: {
  readonly name: string;
  readonly onDone: (name: string | null) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(props.name);
  return (
    <Input
      autoFocus
      size="sm"
      aria-label={gt`Board name`}
      value={draft}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => props.onDone(draft)}
      onKeyDown={(event) => {
        // Enter also ends a Korean or Japanese composition, which is no answer yet.
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") props.onDone(draft);
        if (event.key === "Escape") props.onDone(null);
      }}
    />
  );
}

function BoardRow(props: {
  readonly board: Board;
  readonly selected: boolean;
  readonly deletable: boolean;
  readonly renaming: boolean;
  readonly onRenamingChange: (renaming: boolean) => void;
}) {
  const { board, selected } = props;
  const gt = useGT();
  const showActiveBoard = useShowActiveBoard();
  const label = board.name ?? gt`Board ${{ number: board.number }}`;
  const sessions = boardRefs(board.layout).length;
  if (props.renaming) {
    return (
      <BoardNameInput
        name={label}
        onDone={(name) => {
          // Its own number is no name, so it keeps following the language.
          if (name !== null && name.trim() !== label) renameBoard(board.id, name);
          props.onRenamingChange(false);
        }}
      />
    );
  }
  return (
    <div
      className={cn(
        "group/board-row flex h-8 items-center rounded-md text-sm",
        selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => {
          setActiveBoard(board.id);
          showActiveBoard();
        }}
        onDoubleClick={() => props.onRenamingChange(true)}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 text-start"
      >
        <LayoutGridIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate" dir={textDirection(label)}>
          {label}
        </span>
        {sessions > 0 ? (
          <span
            className="ms-auto shrink-0 text-xs tabular-nums"
            aria-label={gt`Sessions: ${{ count: sessions }}`}
          >
            {sessions}
          </span>
        ) : null}
      </button>
      <span className="me-1 flex shrink-0 opacity-0 focus-within:opacity-100 group-hover/board-row:opacity-100 has-data-popup-open:opacity-100">
        <Menu>
          <MenuTrigger
            render={<Button variant="ghost-muted" size="icon-micro" />}
            aria-label={gt`Actions for ${{ name: label }}`}
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => props.onRenamingChange(true)}>
              <T>Rename</T>
            </MenuItem>
            <MenuItem
              variant="destructive"
              disabled={!props.deletable}
              onClick={() => {
                deleteBoard(board.id);
                if (selected) showActiveBoard();
              }}
            >
              <T>Delete board</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </span>
    </div>
  );
}

/** Every board by name; picking one shows it in the center. */
export function BoardList(props: {
  readonly renamingId: string | null;
  readonly onRenamingIdChange: (id: string | null) => void;
}) {
  const boards = useBoards();
  const active = activeBoard(boards);
  return (
    <div className="flex max-h-56 shrink-0 flex-col gap-0.5 overflow-y-auto px-1.5 pb-2">
      {boards.boards.map((board) => (
        <BoardRow
          key={board.id}
          board={board}
          selected={board.id === active.id}
          deletable={boards.boards.length > 1}
          renaming={props.renamingId === board.id}
          onRenamingChange={(renaming) => props.onRenamingIdChange(renaming ? board.id : null)}
        />
      ))}
    </div>
  );
}
