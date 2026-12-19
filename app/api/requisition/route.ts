import { ApiError, estate, failure } from '@/lib/server';
import { requisitionPdf } from '@/lib/requisition-pdf';
import { requisitionById } from '@/lib/domain';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
  try{
    const {state,actor}=await estate(request);
    if(!actor.roles.includes('manager')||actor.roles.includes('director'))throw new ApiError('Only the estate manager can download the approved pay requisition.',403);
    const week=new URL(request.url).searchParams.get('week');
    const payrollWeek=state.weeks.find(w=>w.weekStart===week);
    const id=new URL(request.url).searchParams.get('id');
    const r=payrollWeek ? (id?requisitionById(payrollWeek,id):payrollWeek.requisition) : undefined;
    if(!r||!r.approvedAt||!r.directorSubmittedAt||r.returnedAt||r.cancelledAt)throw new ApiError('Only manager-approved requisitions submitted to the director have an official PDF.',404);
    const bytes=requisitionPdf(r);
    return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="HORTE-Pay-Requisition-${r.weekStart}-${r.id.slice(-8)}.pdf"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }catch(error){return failure(error);}
}
