import { invokeSafe } from "@/lib/tauri";

export interface NoteSummary {
  id: string;
  title: string;
  folder: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  excerpt: string;
  searchText: string;
  style: NoteStyle;
}

export interface NoteStyle {
  font: "default" | "sans" | "serif" | "mono" | "kai";
  /** Body font-size preset. Legacy `smallFont` maps to "sm". */
  fontSize: "sm" | "md" | "lg" | "xl";
  smallFont: boolean;
  fullWidth: boolean;
  toc: boolean;
  /** True when this note overrides the default appearance from settings. */
  customStyle?: boolean;
}

export const DEFAULT_NOTE_STYLE: NoteStyle = {
  font: "default",
  fontSize: "md",
  smallFont: false,
  fullWidth: false,
  toc: false,
};

export function normalizeNoteStyle(input?: Partial<NoteStyle> | null): NoteStyle {
  const fontSize =
    input?.fontSize === "sm" ||
    input?.fontSize === "md" ||
    input?.fontSize === "lg" ||
    input?.fontSize === "xl"
      ? input.fontSize
      : input?.smallFont === true
        ? "sm"
        : "md";
  return {
    font:
      input?.font === "sans" ||
      input?.font === "serif" ||
      input?.font === "mono" ||
      input?.font === "kai"
        ? input.font
        : "default",
    fontSize,
    smallFont: fontSize === "sm",
    fullWidth: input?.fullWidth === true,
    toc: input?.toc === true,
    customStyle: input?.customStyle === true,
  };
}

export interface NoteFolder {
  path: string;
  name: string;
}

export interface NoteContent {
  id: string;
  title: string;
  folder: string;
  favorite: boolean;
  content: string;
  createdAt: number;
  updatedAt: number;
  style: NoteStyle;
}

export interface NotesListing {
  ok: boolean;
  root?: string;
  notes: NoteSummary[];
  folders: NoteFolder[];
  error?: string;
}

export interface NotesApi {
  list(): Promise<NotesListing>;
  read(id: string): Promise<{ ok: boolean; note?: NoteContent; error?: string }>;
  create(folder?: string): Promise<{ ok: boolean; note?: NoteContent; listing?: NotesListing; error?: string }>;
  save(id: string, content: string): Promise<{ ok: boolean; updatedAt?: number; error?: string }>;
  rename(id: string, title: string): Promise<{ ok: boolean; id?: string; title?: string; listing?: NotesListing; error?: string }>;
  remove(id: string): Promise<{ ok: boolean; listing?: NotesListing; error?: string }>;
  favorite(id: string, favorite: boolean): Promise<{ ok: boolean; listing?: NotesListing; error?: string }>;
  setStyle(id: string, style: NoteStyle): Promise<{ ok: boolean; listing?: NotesListing; error?: string }>;
  createFolder(name: string): Promise<{ ok: boolean; folder?: string; listing?: NotesListing; error?: string }>;
  deleteFolder(path: string): Promise<{ ok: boolean; listing?: NotesListing; error?: string }>;
  move(id: string, folder: string | null): Promise<{ ok: boolean; id?: string; folder?: string; listing?: NotesListing; error?: string }>;
  reorder(notes: string[], folders: string[]): Promise<{ ok: boolean; listing?: NotesListing; error?: string }>;
  hide(): Promise<{ ok?: boolean }>;
}

const invoke = <T extends object>(command: string, args: Record<string, unknown> = {}) =>
  invokeSafe<T>(command, args) as unknown as Promise<T>;

export const notesAPI: NotesApi = {
  list: () => invoke<NotesListing>("notes_list"),
  read: (id) => invoke<{ ok: boolean; note?: NoteContent; error?: string }>("notes_read", { id }),
  create: (folder) => invoke("notes_create", { folder: folder ?? null }),
  save: (id, content) => invoke("notes_save", { id, content }),
  rename: (id, title) => invoke("notes_rename", { id, title }),
  remove: (id) => invoke("notes_delete", { id }),
  favorite: (id, favorite) => invoke("notes_set_favorite", { id, favorite }),
  setStyle: (id, style) => invoke("notes_set_style", { id, style }),
  createFolder: (name) => invoke("notes_create_folder", { name }),
  deleteFolder: (path) => invoke("notes_delete_folder", { path }),
  move: (id, folder) => invoke("notes_move", { id, folder }),
  reorder: (notes, folders) => invoke("notes_reorder", { notes, folders }),
  hide: () => invoke("notes_hide"),
};
