import type {NavigationProject,SessionRow} from '../src/workspace-domain.ts';
export type TreeOptions={expanded?:Set<string>;query?:string;selectedSession?:string|null;renamingSession?:string|null;openSessionMenu?:string|null;icon?:(name:string)=>string;dirty?:Set<string>};
export function taskStatus(row:Partial<SessionRow>):string;
export function treeRows(projects:NavigationProject[],options?:TreeOptions):{kind:'project'|'workspace'|'task';key:string;parent?:string;pid:string;wid?:string;item:{id:string};open?:boolean}[];
export function renderProjectTree(projects:NavigationProject[],options?:TreeOptions):string;
