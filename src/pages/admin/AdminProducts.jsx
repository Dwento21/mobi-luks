import { useEffect, useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Search, Plus, MoreHorizontal, Edit, Trash2, Image as ImageIcon, Loader2, X } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import PaginationControls from '@/components/PaginationControls';
import { formatUAH } from '@/lib/currency';
import { createAdminProduct, deleteAdminProduct, fetchAdminProductsPage, updateAdminProduct } from '@/lib/storeApi';
import { toast } from 'sonner';

const PAGE_SIZE = 20;

const getStockBadge = (stock, inStock) => {
  if (!inStock || stock <= 0) return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 border-none">Немає в наявності</Badge>;
  if (stock <= 10) return <Badge className="bg-yellow-100 text-yellow-800 hover:bg-yellow-100 border-none">Закінчується ({stock})</Badge>;
  return <Badge className="bg-green-100 text-green-800 hover:bg-green-100 border-none">В наявності ({stock})</Badge>;
};

const initialFormState = {
  name: '',
  price: '',
  oldPrice: '',
  description: '',
  category: 'other',
  brand: '',
  imageUrl: '',
  imageBase64: '',
  stockQuantity: '0',
  featuresText: '',
  colorsText: '',
  storageOptionsText: '',
  specsText: '{}',
  isActive: true,
  badge: '',
};

function splitCommaSeparated(value) {
  return String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function productToForm(product) {
  return {
    name: product.name || '',
    price: product.price != null ? String(product.price) : '',
    oldPrice: product.oldPrice != null ? String(product.oldPrice) : '',
    description: product.description || '',
    category: product.category || 'other',
    brand: product.brand || '',
    imageUrl: product.image || '',
    imageBase64: '',
    stockQuantity: product.stock != null ? String(product.stock) : '0',
    featuresText: Array.isArray(product.features) ? product.features.join(', ') : '',
    colorsText: Array.isArray(product.colors) ? product.colors.join(', ') : '',
    storageOptionsText: Array.isArray(product.storage) ? product.storage.join(', ') : '',
    specsText: JSON.stringify(product.specs || {}, null, 2),
    isActive: product.isActive !== false,
    badge: product.badge || '',
  };
}

export default function AdminProducts() {
  const [searchTerm, setSearchTerm] = useState('');
  const [products, setProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isCreateLoading, setIsCreateLoading] = useState(false);
  const [formData, setFormData] = useState(initialFormState);
  const [editingProductId, setEditingProductId] = useState(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const data = await fetchAdminProductsPage({
          searchTerm,
          page,
          pageSize: PAGE_SIZE,
        });

        if (!ignore) {
          setProducts(data.products);
          setTotalPages(data.totalPages);
          setTotalProducts(data.total);
        }
      } catch (e) {
        if (!ignore) {
          setError(e?.message || 'Не вдалося завантажити товари');
          setProducts([]);
          setTotalPages(1);
          setTotalProducts(0);
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    const timer = setTimeout(load, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [searchTerm, page]);

  const closeFormDialog = () => {
    setIsFormOpen(false);
    setEditingProductId(null);
    setFormData(initialFormState);
  };

  const openCreateDialog = () => {
    setEditingProductId(null);
    setFormData(initialFormState);
    setIsFormOpen(true);
  };

  const openEditDialog = (product) => {
    setEditingProductId(product.id);
    setFormData(productToForm(product));
    setIsFormOpen(true);
  };

  const handleFormChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Оберіть файл зображення');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setFormData((prev) => ({
        ...prev,
        imageBase64: String(reader.result || ''),
      }));
    };
    reader.onerror = () => {
      toast.error('Не вдалося прочитати файл зображення');
    };
    reader.readAsDataURL(file);
  };

  const submitProduct = async (e) => {
    e.preventDefault();

    const name = formData.name.trim();
    const price = Number(formData.price);
    const stockQuantity = Number(formData.stockQuantity);
    const oldPrice = formData.oldPrice === '' ? null : Number(formData.oldPrice);

    if (!name) return toast.error('Вкажіть назву товару');
    if (!Number.isFinite(price) || price < 0) return toast.error('Вкажіть коректну ціну');
    if (!Number.isFinite(stockQuantity) || stockQuantity < 0) return toast.error('Вкажіть коректний залишок');
    if (oldPrice != null && (!Number.isFinite(oldPrice) || oldPrice < 0)) return toast.error('Стара ціна некоректна');

    let specs = {};
    if (formData.specsText.trim()) {
      try {
        specs = JSON.parse(formData.specsText);
      } catch {
        return toast.error('Характеристики мають бути валідним JSON');
      }
    }

    const payload = {
      name,
      price,
      oldPrice,
      description: formData.description,
      category: formData.category,
      brand: formData.brand,
      imageUrl: formData.imageUrl,
      imageBase64: formData.imageBase64,
      stockQuantity,
      features: splitCommaSeparated(formData.featuresText),
      colors: splitCommaSeparated(formData.colorsText),
      storageOptions: splitCommaSeparated(formData.storageOptionsText),
      specs,
      isActive: formData.isActive,
      badge: formData.badge,
    };

    setIsCreateLoading(true);
    try {
      if (editingProductId) {
        const updated = await updateAdminProduct(editingProductId, payload);
        setProducts((prev) => prev.map((product) => (product.id === editingProductId ? updated : product)));
        toast.success('Товар успішно оновлено');
      } else {
        const created = await createAdminProduct(payload);
        if (page === 1 && created) {
          setProducts((prev) => [created, ...prev].slice(0, PAGE_SIZE));
        } else {
          setPage(1);
        }
        setTotalProducts((prev) => prev + 1);
        toast.success('Товар успішно створено');
      }

      closeFormDialog();
    } catch (createError) {
      toast.error(createError?.message || 'Помилка збереження товару');
    } finally {
      setIsCreateLoading(false);
    }
  };

  const handleDeleteProduct = async (product) => {
    const confirmed = window.confirm(`Видалити товар "${product.name}"? Він буде прихований з каталогу.`);
    if (!confirmed) return;

    try {
      await deleteAdminProduct(product.id);
      toast.success('Товар приховано з каталогу');

      if (products.length === 1 && page > 1) {
        setPage((prev) => prev - 1);
      } else {
        setProducts((prev) => prev.filter((item) => item.id !== product.id));
      }

      setTotalProducts((prev) => Math.max(0, prev - 1));
      if (editingProductId === product.id) closeFormDialog();
    } catch (errorMessage) {
      toast.error(errorMessage?.message || 'Не вдалося видалити товар');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Товари</h1>
          <p className="text-zinc-500">Управління каталогом, цінами та залишками з бази даних.</p>
        </div>
        <Button className="bg-blue-600 hover:bg-blue-700 text-white gap-2" onClick={openCreateDialog}>
          <Plus className="w-4 h-4" /> Додати товар
        </Button>
      </div>

      {isFormOpen ? (
        <div className="bg-white rounded-xl border border-zinc-200 shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-zinc-900">{editingProductId ? 'Редагувати товар' : 'Новий товар'}</h2>
            <Button variant="ghost" size="icon" onClick={closeFormDialog}>
              <X className="w-4 h-4" />
            </Button>
          </div>
          <form className="space-y-4" onSubmit={submitProduct}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input name="name" placeholder="Назва товару" value={formData.name} onChange={handleFormChange} />
              <Input name="brand" placeholder="Бренд" value={formData.brand} onChange={handleFormChange} />
              <Input name="category" placeholder="Категорія (наприклад smartphones)" value={formData.category} onChange={handleFormChange} />
              <Input name="badge" placeholder="Бейдж (наприклад New або -10%)" value={formData.badge} onChange={handleFormChange} />
              <Input name="price" placeholder="Ціна" type="number" min="0" step="0.01" value={formData.price} onChange={handleFormChange} />
              <Input name="oldPrice" placeholder="Стара ціна (необов'язково)" type="number" min="0" step="0.01" value={formData.oldPrice} onChange={handleFormChange} />
              <Input name="stockQuantity" placeholder="Кількість на складі" type="number" min="0" step="1" value={formData.stockQuantity} onChange={handleFormChange} />
              <Input name="imageUrl" placeholder="URL фото (необов'язково)" value={formData.imageUrl} onChange={handleFormChange} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input name="colorsText" placeholder="Кольори через кому" value={formData.colorsText} onChange={handleFormChange} />
              <Input name="storageOptionsText" placeholder="Пам'ять через кому" value={formData.storageOptionsText} onChange={handleFormChange} />
              <Input name="featuresText" placeholder="Фічі через кому" value={formData.featuresText} onChange={handleFormChange} />
              <div className="flex items-center gap-3 px-3 h-10 border border-zinc-200 rounded-md">
                <input id="isActive" name="isActive" type="checkbox" checked={formData.isActive} onChange={handleFormChange} />
                <label htmlFor="isActive" className="text-sm text-zinc-700 cursor-pointer">Активний товар</label>
              </div>
            </div>

            <textarea
              name="description"
              className="w-full min-h-24 rounded-md border border-zinc-200 p-3 text-sm"
              placeholder="Опис товару"
              value={formData.description}
              onChange={handleFormChange}
            />
            <textarea
              name="specsText"
              className="w-full min-h-24 rounded-md border border-zinc-200 p-3 text-sm font-mono"
              placeholder='Характеристики JSON, наприклад {"ram":"8GB","camera":"48MP"}'
              value={formData.specsText}
              onChange={handleFormChange}
            />

            <div className="space-y-2">
              <label className="text-sm text-zinc-700">Upload фото</label>
              <Input type="file" accept="image/*" onChange={handleImageUpload} />
              {formData.imageBase64 || formData.imageUrl ? (
                <img src={formData.imageBase64 || formData.imageUrl} alt="Preview" className="w-28 h-28 rounded-md border border-zinc-200 object-cover" />
              ) : null}
            </div>

            <div className="flex gap-3">
              <Button type="submit" disabled={isCreateLoading} className="bg-blue-600 hover:bg-blue-700 text-white">
                {isCreateLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : editingProductId ? 'Зберегти зміни' : 'Створити товар'}
              </Button>
              <Button type="button" variant="outline" onClick={closeFormDialog}>
                Скасувати
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-zinc-200 flex items-center gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <Input
              placeholder="Пошук товарів..."
              className="pl-9 bg-zinc-50"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="text-sm text-zinc-500">Усього: {totalProducts}</div>
        </div>

        {isLoading ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
          </div>
        ) : error ? (
          <div className="py-12 text-center">
            <p className="text-red-600 font-medium">{error}</p>
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[80px]">Фото</TableHead>
                  <TableHead>Назва товару</TableHead>
                  <TableHead>Категорія</TableHead>
                  <TableHead>Ціна</TableHead>
                  <TableHead>Наявність</TableHead>
                  <TableHead className="w-[80px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      <div className="w-12 h-12 rounded-md border border-zinc-200 bg-zinc-50 flex items-center justify-center p-1 overflow-hidden">
                        {product.image ? (
                          <img src={product.image} alt={product.name} className="w-full h-full object-contain mix-blend-multiply" />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-zinc-400" />
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-medium text-zinc-900">{product.name}</TableCell>
                    <TableCell className="text-zinc-500">{product.category}</TableCell>
                    <TableCell className="font-medium text-zinc-900">{formatUAH(product.price)}</TableCell>
                    <TableCell>{getStockBadge(product.stock, product.inStock)}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" className="h-8 w-8 p-0" />}>
                          <span className="sr-only">Відкрити меню</span>
                          <MoreHorizontal className="h-4 w-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Дії</DropdownMenuLabel>
                          <DropdownMenuItem className="cursor-pointer" onSelect={() => openEditDialog(product)}>
                            <Edit className="mr-2 h-4 w-4" /> Редагувати
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="cursor-pointer text-red-600 focus:text-red-600 focus:bg-red-50" onSelect={() => handleDeleteProduct(product)}>
                            <Trash2 className="mr-2 h-4 w-4" /> Видалити
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
                {products.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-10 text-zinc-500">
                      Товари не знайдені
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>

            <PaginationControls page={page} totalPages={totalPages} onPageChange={setPage} className="p-4" />
          </>
        )}
      </div>
    </div>
  );
}
