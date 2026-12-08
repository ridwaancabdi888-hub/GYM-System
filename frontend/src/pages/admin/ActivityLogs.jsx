import { useEffect, useState } from 'react';
import api, { apiErrorMessage } from '../../services/api.js';
import { useToast } from '../../components/Toast.jsx';
import DataTable from '../../components/DataTable.jsx';
import { Input } from '../../components/FormField.jsx';
import Pagination from '../../components/Pagination.jsx';

const PAGE_SIZE = 30;

export default function ActivityLogs() {
  const toast = useToast();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  async function load() {
    setLoading(true);
    try {
      const params = { page, pageSize: PAGE_SIZE };
      if (date) params.date = date;
      const { data } = await api.get('/activity-logs', { params });
      setLogs(data.activityLogs);
      setTotal(data.total || 0);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, page]);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900">Staff Activity Logs</h1>
        <p className="text-sm text-slate-500">See what your staff have been doing.</p>
      </div>

      <div className="mb-4">
        <Input
          type="date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setPage(1);
          }}
          className="max-w-[200px]"
        />
      </div>

      <DataTable
        caption="Staff activity log"
        loading={loading}
        rows={logs}
        emptyTitle="No activity recorded yet"
        columns={[
          { key: 'created_at', header: 'Date & Time', render: (l) => new Date(l.created_at).toLocaleString() },
          { key: 'user', header: 'Staff Member', render: (l) => l.users?.full_name || 'Unknown' },
          { key: 'action', header: 'Action' },
        ]}
      />
      <Pagination label="Activity log pages" page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} disabled={loading} />
    </div>
  );
}
