type Subject = { planId: string; revision: number } | { requestId: string } | { approvalId: string } | { reviewRunId: string };

export function interventionKey(sessionId: string, subject: Subject): string {
  if ('planId' in subject) return `${sessionId}:plan:${subject.planId}:${subject.revision}`;
  if ('requestId' in subject) return `${sessionId}:request:${subject.requestId}`;
  if ('approvalId' in subject) return `${sessionId}:approval:${subject.approvalId}`;
  return `${sessionId}:review:${subject.reviewRunId}`;
}
