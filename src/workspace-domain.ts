import { z } from 'zod';
import { projectSchema, taskSchema, runSchema } from './domain.ts';
import type { Project } from './domain.ts';
export const modelPreferenceSchema = z.object({provider:z.string().max(160),model:z.string().max(200),thinkingLevel:z.enum(['off','minimal','low','medium','high','xhigh','max'])}).strict();
export type ModelPreference = z.infer<typeof modelPreferenceSchema>;
export const repositoryRecordSchema = z.object({id:z.uuid(),projectId:z.uuid(),commonDir:z.string().nullable(),createdAt:z.string()}).strict();
export type RepositoryRecord = z.infer<typeof repositoryRecordSchema>;
export const workspaceRecordSchema = z.object({id:z.uuid(),projectId:z.uuid(),repositoryId:z.uuid(),path:z.string().min(1),name:z.string().trim().min(1).max(120),createdAt:z.string()}).strict();
export type WorkspaceRecord = z.infer<typeof workspaceRecordSchema>;
export const sessionRecordSchema = z.object({id:z.uuid(),workspaceId:z.uuid(),title:z.string().trim().min(1).max(120),draft:z.string().max(20000),intent:z.enum(['plan','ask']),model:modelPreferenceSchema,archivedAt:z.string().nullable(),createdAt:z.string(),updatedAt:z.string(),lastVisitedAt:z.string(),messages:projectSchema.shape.messages,tasks:z.array(taskSchema),runs:z.array(runSchema)}).strict();
export type SessionRecord = z.infer<typeof sessionRecordSchema>;
export type SessionRow = Pick<SessionRecord,'id'|'workspaceId'|'title'|'archivedAt'|'createdAt'|'updatedAt'|'lastVisitedAt'> & {busy:boolean;lastRunStatus:SessionRecord['runs'][number]['status']|null;lastTaskStatus:SessionRecord['tasks'][number]['status']|null;hasMessages:boolean};
export const projectRecordSchema = projectSchema.omit({path:true,messages:true,tasks:true,runs:true}).extend({repositoryId:z.uuid(),defaultWorkspaceId:z.uuid()}).strict();
export type ProjectRecord = z.infer<typeof projectRecordSchema>;
export type ProjectView = Project & {repository:RepositoryRecord;workspace:WorkspaceRecord;session:SessionRecord;workspaces:WorkspaceRecord[];sessions:SessionRow[]};
export type WorkspaceView = Omit<ProjectView,'session'> & {session:SessionRecord|null};

export type NavigationProject={id:string;name:string;workspaces:(WorkspaceRecord&{sessions:SessionRow[]})[]};
