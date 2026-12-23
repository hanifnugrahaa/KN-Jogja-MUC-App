import { Badge } from '@/components/ui/badge'

const positive = new Set(['Active', 'Pass', 'Complete', 'Completed', 'Recognized', 'Verified', 'Adjusted', 'Approved', 'Published', 'Synced', 'Configured'])
const attention = new Set(['Pending', 'Requested', 'Revision Required', 'Retake MUC', 'Needs Review', 'Waiting for Group', 'Awaiting Evaluation', 'Setup required'])
const negative = new Set(['Cancelled', 'Declined', 'Invalidated', 'Inactive', 'Failed'])
const active = new Set(['Ready to MUC', 'MUC Scheduled', 'Scheduled', 'In Progress', 'Open'])

export function ManagementStatus({ children }: { children: string }) {
  const tone = positive.has(children) ? 'positive' : attention.has(children) ? 'attention' : negative.has(children) ? 'negative' : active.has(children) ? 'active' : 'neutral'
  return <Badge variant="outline" className="management-status" data-tone={tone}>{children}</Badge>
}
