import { PageHeader } from '@/components/oficina-ui/PageHeader';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { NotificationsPanel } from '@/components/NotificationsPanel';

export default function WorkshopAvisos() {
  return (
    <WorkshopLayout>
      <div className="max-w-6xl mx-auto mb-5"><PageHeader title="Avisos" /></div>
      <div className="max-w-6xl mx-auto">
        <div className="max-w-2xl"><NotificationsPanel /></div>
      </div>
    </WorkshopLayout>
  );
}
