import { ExternalLink, FileInput } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

const formUrl = 'https://docs.google.com/forms/d/1Gf0H1VLC424kcZVO0cUmnETeLB2aUrYkCQnyn3VcUpU/viewform'

export function TeacherSubmission() {
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" className="public-dashboard-login"><FileInput aria-hidden="true" />Teacher Submission</Button>
    </DialogTrigger>
    <DialogContent className="flex h-[88dvh] max-h-[900px] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
      <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
        <DialogTitle>Teacher Submission</DialogTitle>
        <DialogDescription className="sr-only">Complete the teacher learning submission form.</DialogDescription>
      </DialogHeader>
      <iframe src={formUrl + '?embedded=true'} title="Part Time Teacher Learning Submission" className="min-h-0 w-full flex-1 border-0 bg-white" />
      <DialogFooter className="m-0 shrink-0 rounded-none px-4 py-3">
        <Button variant="ghost" size="sm" asChild><a href={formUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in new tab</a></Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
