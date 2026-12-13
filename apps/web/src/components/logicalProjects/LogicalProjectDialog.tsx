import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import type { LogicalProjectTag, ProjectId } from "@t3tools/contracts";
import { logicalProjectIdOfFolder } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { FolderIcon, MessageSquareIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { useDelegatedUnderParent, useProjects, useThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { textDirection } from "../../textDirection";
import {
  useLogicalProjectActions,
  useLogicalProjectSelection,
  useLogicalProjects,
} from "../../logicalProjects/useLogicalProjects";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

type Request = { kind: "create" } | { kind: "manage"; projectId: string };

const useRequest = create<{ request: (Request & { key: string }) | null }>(() => ({
  request: null,
}));

export function openLogicalProjectDialog(request: Request) {
  useRequest.setState({ request: { ...request, key: randomUUID() } });
}

export function LogicalProjectDialogHost() {
  const request = useRequest((s) => s.request);
  if (!request) return null;
  const close = () => {
    if (useRequest.getState().request === request) useRequest.setState({ request: null });
  };
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      <LogicalProjectDialog request={request} close={close} />
    </DialogWindow>
  );
}

function TagPicker(props: {
  readonly value: LogicalProjectTag | null;
  readonly onChange: (tag: LogicalProjectTag | null) => void;
}) {
  const gt = useGT();
  return (
    <ToggleGroup
      aria-label={gt`Project tag`}
      className="w-full *:flex-1"
      value={props.value === null ? [] : [props.value]}
      onValueChange={(next) => {
        const value = next[0];
        props.onChange(
          value === "company" || value === "personal" || value === "school" ? value : null,
        );
      }}
    >
      <Toggle value="company">
        <T context="project tag">Company</T>
      </Toggle>
      <Toggle value="personal">
        <T context="project tag">Personal</T>
      </Toggle>
      <Toggle value="school">
        <T context="project tag">School</T>
      </Toggle>
    </ToggleGroup>
  );
}

function LogicalProjectDialog({ request, close }: { request: Request; close: () => void }) {
  return request.kind === "create" ? (
    <CreateDialog close={close} />
  ) : (
    <ManageDialog projectId={request.projectId} close={close} />
  );
}

function CreateDialog({ close }: { close: () => void }) {
  const gt = useGT();
  const actions = useLogicalProjectActions();
  const [, setSelection] = useLogicalProjectSelection();
  const [name, setName] = useState("");
  const [tag, setTag] = useState<LogicalProjectTag | null>(null);
  const submit = () => {
    if (!name.trim()) return;
    setSelection(actions.create(name, tag));
    close();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>New project</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <Input
                aria-label={gt`Project name`}
                placeholder={gt`Project name`}
                dir="auto"
                autoFocus
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <TagPicker value={tag} onChange={setTag} />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              <T>Create project</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function ManageDialog({ projectId, close }: { projectId: string; close: () => void }) {
  const gt = useGT();
  const projects = useLogicalProjects();
  const project = projects.find((candidate) => candidate.id === projectId);
  const actions = useLogicalProjectActions();
  const [, setSelection] = useLogicalProjectSelection();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const folders = useProjects().filter(
    (folder) =>
      folder.environmentId === primaryEnvironmentId && !folder.isScratch && !folder.archivedAt,
  );
  const threads = filterVisibleThreadListThreads(useThreadShells(), {
    delegatedUnderParent: useDelegatedUnderParent(),
  }).filter((thread) => thread.environmentId === primaryEnvironmentId);
  const [name, setName] = useState(project?.name ?? "");
  const [tag, setTag] = useState<LogicalProjectTag | null>(project?.tag ?? null);
  const [notes, setNotes] = useState(project?.notes ?? "");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [splitName, setSplitName] = useState("");

  if (!project) return null;

  const memberFolders = folders.filter((folder) => project.projectIds.includes(folder.id));
  const otherFolders = folders.filter((folder) => !project.projectIds.includes(folder.id));
  const memberThreads = threads.filter((thread) => thread.group?.id === project.id);
  const otherThreads = threads.filter((thread) => thread.group?.id !== project.id);
  const ownerName = (folderId: string) =>
    projects.find((candidate) => candidate.id === logicalProjectIdOfFolder(folderId, projects))
      ?.name;
  const toggle = (key: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const save = () => {
    if (!name.trim()) return;
    actions.update(project.id, { name, tag, notes });
    close();
  };
  const split = () => {
    if (!splitName.trim() || picked.size === 0) return;
    const folderIds = memberFolders
      .filter((folder) => picked.has(`folder:${folder.id}`))
      .map((folder) => folder.id as ProjectId);
    const movedThreads = memberThreads.filter((thread) => picked.has(`thread:${thread.id}`));
    setSelection(actions.split(project.id, { name: splitName, tag }, folderIds, movedThreads));
    close();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span dir={textDirection(project.name)}>{project.name}</span>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <Input
                aria-label={gt`Project name`}
                dir="auto"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <TagPicker value={tag} onChange={setTag} />
              <Textarea
                aria-label={gt`Project notes`}
                placeholder={gt`Notes the top manager can read`}
                dir="auto"
                rows={3}
                maxLength={8000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />

              <section className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <h3 className="font-medium text-sm">
                    <T>Folders</T>
                  </h3>
                  <Menu>
                    <MenuTrigger
                      render={<Button type="button" variant="ghost" size="compact" />}
                      disabled={otherFolders.length === 0}
                    >
                      <PlusIcon aria-hidden />
                      <T>Add folder</T>
                    </MenuTrigger>
                    <MenuPopup align="end">
                      {otherFolders.map((folder) => {
                        const owner = ownerName(folder.id);
                        return (
                          <MenuItem
                            key={folder.id}
                            onClick={() => actions.moveFolder(folder.id, project.id)}
                          >
                            <FolderIcon aria-hidden />
                            <span className="truncate">{folder.title}</span>
                            {owner ? (
                              <span className="ms-auto text-muted-foreground text-xs">{owner}</span>
                            ) : null}
                          </MenuItem>
                        );
                      })}
                    </MenuPopup>
                  </Menu>
                </div>
                {memberFolders.length === 0 ? (
                  <p className="text-muted-foreground text-xs">
                    <T>No folders yet. Threads in a folder you add join this project.</T>
                  </p>
                ) : null}
                {memberFolders.map((folder) => (
                  <MemberRow
                    key={folder.id}
                    icon={<FolderIcon className="size-4 text-muted-foreground" aria-hidden />}
                    label={folder.title}
                    detail={folder.workspaceRoot}
                    checked={picked.has(`folder:${folder.id}`)}
                    onCheckedChange={(on) => toggle(`folder:${folder.id}`, on)}
                    onRemove={() => actions.moveFolder(folder.id, null)}
                  />
                ))}
              </section>

              <section className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <h3 className="font-medium text-sm">
                    <T>Threads added on their own</T>
                  </h3>
                  <Menu>
                    <MenuTrigger
                      render={<Button type="button" variant="ghost" size="compact" />}
                      disabled={otherThreads.length === 0}
                    >
                      <PlusIcon aria-hidden />
                      <T>Add thread</T>
                    </MenuTrigger>
                    <MenuPopup align="end" className="max-h-80">
                      {otherThreads.map((thread) => (
                        <MenuItem
                          key={thread.id}
                          onClick={() => actions.moveThread(thread, project.id)}
                        >
                          <MessageSquareIcon aria-hidden />
                          <span className="truncate" dir={textDirection(thread.title)}>
                            {thread.title}
                          </span>
                        </MenuItem>
                      ))}
                    </MenuPopup>
                  </Menu>
                </div>
                {memberThreads.map((thread) => (
                  <MemberRow
                    key={thread.id}
                    icon={
                      <MessageSquareIcon className="size-4 text-muted-foreground" aria-hidden />
                    }
                    label={thread.title}
                    checked={picked.has(`thread:${thread.id}`)}
                    onCheckedChange={(on) => toggle(`thread:${thread.id}`, on)}
                    onRemove={() => actions.moveThread(thread, null)}
                  />
                ))}
              </section>

              {picked.size > 0 ? (
                <section className="flex items-center gap-2 rounded-md border p-2">
                  <Input
                    aria-label={gt`New project name`}
                    placeholder={gt`New project for the checked items`}
                    dir="auto"
                    maxLength={80}
                    value={splitName}
                    onChange={(event) => setSplitName(event.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!splitName.trim()}
                    onClick={split}
                  >
                    <T>Split off</T>
                  </Button>
                </section>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="destructive-outline"
              className="me-auto"
              onClick={() => {
                actions.remove(project.id);
                setSelection(null);
                close();
              }}
            >
              <T>Delete project</T>
            </Button>
            <Button type="button" variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function MemberRow(props: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly detail?: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex h-9 items-center gap-2 rounded-md px-1 hover:bg-accent">
      <Checkbox
        aria-label={gt`Pick ${{ name: props.label }} to split off`}
        checked={props.checked}
        onCheckedChange={(checked) => props.onCheckedChange(checked === true)}
      />
      {props.icon}
      <span className="min-w-0 truncate text-sm" dir={textDirection(props.label)}>
        {props.label}
      </span>
      {props.detail ? (
        <span className="min-w-0 truncate text-muted-foreground text-xs">{props.detail}</span>
      ) : null}
      <Button
        type="button"
        variant="ghost-muted"
        size="icon-xs"
        className="ms-auto shrink-0"
        aria-label={gt`Remove ${{ name: props.label }} from this project`}
        onClick={props.onRemove}
      >
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}
