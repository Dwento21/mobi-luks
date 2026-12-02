import { useEffect, useMemo, useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Search, MoreHorizontal, Eye, Ban, Mail, Loader2 } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import { fetchAdminCustomers } from '@/lib/storeApi';
import { formatUAH } from '@/lib/currency';

function formatLastActive(dateString) {
  if (!dateString) return '—';
  const date = new Date(dateString);
  return date.toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export default function AdminCustomers() {
  const [searchTerm, setSearchTerm] = useState('');
  const [customers, setCustomers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const data = await fetchAdminCustomers(searchTerm);
        if (!ignore) setCustomers(data);
      } catch (nextError) {
        if (!ignore) setError(nextError?.message || 'Не вдалося завантажити клієнтів');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    const timer = setTimeout(load, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [searchTerm]);

  const rows = useMemo(() => customers, [customers]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Клієнти</h1>
          <p className="text-zinc-500">Управління базою клієнтів та історією покупок.</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-zinc-200 flex items-center gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <Input
              placeholder="Пошук за ім'ям, email або телефоном..."
              className="pl-9 bg-zinc-50"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
            />
          </div>
        </div>

        {isLoading ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-orange-500" />
          </div>
        ) : error ? (
          <div className="py-12 text-center">
            <p className="text-red-600 font-medium">{error}</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Клієнт</TableHead>
                <TableHead>Контакти</TableHead>
                <TableHead className="text-center">Замовлення</TableHead>
                <TableHead className="text-right">Витрачено</TableHead>
                <TableHead>Остання активність</TableHead>
                <TableHead className="w-[80px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((customer) => (
                <TableRow key={customer.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar className="w-8 h-8">
                        <AvatarFallback className="bg-orange-100 text-orange-700 text-xs">
                          {customer.name
                            .split(' ')
                            .filter(Boolean)
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join('')
                            .toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="font-medium text-zinc-900">{customer.name}</div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm text-zinc-900">{customer.email || '—'}</div>
                    <div className="text-xs text-zinc-500">{customer.phone || '—'}</div>
                  </TableCell>
                  <TableCell className="text-center font-medium text-zinc-900">{customer.orders}</TableCell>
                  <TableCell className="text-right font-medium text-zinc-900">{formatUAH(customer.spent)}</TableCell>
                  <TableCell className="text-zinc-500">{formatLastActive(customer.lastActive)}</TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" className="h-8 w-8 p-0" />}>
                        <span className="sr-only">Відкрити меню</span>
                        <MoreHorizontal className="h-4 w-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>Дії</DropdownMenuLabel>
                        <DropdownMenuItem
                          className="cursor-pointer"
                          onClick={() => toast.message(`Профіль клієнта: ${customer.name}`)}
                        >
                          <Eye className="mr-2 h-4 w-4" /> Профіль клієнта
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="cursor-pointer"
                          onClick={() => {
                            if (!customer.email) {
                              toast.error('У клієнта немає email');
                              return;
                            }

                            window.location.href = `mailto:${customer.email}`;
                          }}
                        >
                          <Mail className="mr-2 h-4 w-4" /> Написати email
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="cursor-pointer text-red-600 focus:text-red-600 focus:bg-red-50"
                          onClick={() => toast.error('Блокування клієнтів поки не підтримується')}
                        >
                          <Ban className="mr-2 h-4 w-4" /> Заблокувати
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-10 text-zinc-500">
                    Клієнтів не знайдено
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
