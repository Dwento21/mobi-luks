import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { normalizeProductImageSource } from '@/lib/imageNormalization';
import {
  createAdminProduct,
  deleteAdminProduct,
  fetchAdminProductsPage,
  fetchProductCategories,
  updateAdminProduct,
  uploadProductDescriptionImage,
} from '@/lib/storeApi';
import { toast } from 'sonner';

const PAGE_SIZE = 20;
const NEW_CATEGORY_VALUE = '__new_category__';
const STOCK_FILTERS = [
  { key: 'in_stock', label: 'Є в наявності' },
  { key: 'low_stock', label: 'Закінчуються' },
  { key: 'out_of_stock', label: 'Немає / приховані' },
];
const COLOR_PRESETS = ['Чорний', 'Білий', 'Сірий', 'Синій', 'Зелений', 'Золотий', 'Фіолетовий', 'Титановий'];
const STORAGE_PRESETS = ['4/64', '4/128', '6/128', '8/128', '8/256', '12/256', '12/512', '16/512'];
const PRODUCT_IMAGE_SIZE = 1400;
const PRODUCT_IMAGE_OUTPUT_TYPE = 'image/jpeg';
const PRODUCT_IMAGE_OUTPUT_QUALITY = 0.92;
const PRODUCT_IMAGE_NORMALIZATION_OPTIONS = {
  size: PRODUCT_IMAGE_SIZE,
  paddingRatio: 0.06,
  outputType: PRODUCT_IMAGE_OUTPUT_TYPE,
  quality: PRODUCT_IMAGE_OUTPUT_QUALITY,
};

const initialFormState = {
  name: '',
  price: '',
  oldPrice: '',
  description: '',
  category: '',
  customCategory: '',
  brand: '',
  imageUrlsText: '',
  uploadedImages: [],
  stockQuantity: '0',
  featuresText: '',
  colorsText: '',
  storageOptionsText: '',
  specsText: '{}',
  isActive: true,
  badge: '',
};

const initialStockFilterState = {
  in_stock: true,
  low_stock: true,
  out_of_stock: true,
};

function getStockBadge(stock, isActive) {
  if (!isActive) {
    return <Badge className="border-none bg-zinc-200 text-zinc-700 hover:bg-zinc-200">Приховано</Badge>;
  }

  if (stock <= 0) {
    return <Badge className="border-none bg-red-100 text-red-800 hover:bg-red-100">Немає в наявності</Badge>;
  }

  if (stock <= 10) {
    return <Badge className="border-none bg-yellow-100 text-yellow-800 hover:bg-yellow-100">Закінчуються ({stock})</Badge>;
  }

  return <Badge className="border-none bg-green-100 text-green-800 hover:bg-green-100">В наявності ({stock})</Badge>;
}

function splitCommaSeparated(value) {
  return String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function splitLineSeparated(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function sanitizeWholeNumberInput(value) {
  return String(value ?? '').replace(/[^\d]/g, '');
}

function normalizeWholeNumberInput(value, fallback = '0') {
  const sanitized = sanitizeWholeNumberInput(value);
  if (sanitized === '') return fallback;
  return String(Math.max(0, Math.floor(Number(sanitized) || 0)));
}

function uniqueStrings(values) {
  const seen = new Set();
  return values
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value) => {
      if (seen.has(value)) return false;
      seen.add(value);
      return true;
    });
}

function togglePresetValue(value, preset) {
  const parts = splitCommaSeparated(value);
  if (parts.includes(preset)) {
    return parts.filter((item) => item !== preset).join(', ');
  }

  return [...parts, preset].join(', ');
}

function formatCategoryLabel(category) {
  const normalized = String(category || '').trim();
  if (!normalized) return 'Без категорії';
  return normalized
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function normalizeProductImages(product) {
  return uniqueStrings(Array.isArray(product.images) && product.images.length ? product.images : [product.image]);
}

function parseSpecsText(specsText) {
  try {
    const parsed = JSON.parse(String(specsText || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getFormVariants(specsText) {
  const specs = parseSpecsText(specsText);
  return Array.isArray(specs.variants) ? specs.variants : [];
}

function stringifySpecs(specs) {
  return JSON.stringify(specs || {}, null, 2);
}

function normalizeSpecsForSubmit(specs) {
  if (!specs || typeof specs !== 'object' || !Array.isArray(specs.variants)) return specs || {};

  return {
    ...specs,
    variants: specs.variants.map((variant) => {
      if (!variant || typeof variant !== 'object') return variant;
      const normalizedStock = normalizeWholeNumberInput(variant.stockQuantity ?? variant.stock ?? '0');

      return {
        ...variant,
        stockQuantity: Number(normalizedStock),
        inStock: variant.inStock !== false && Number(normalizedStock) > 0,
      };
    }),
  };
}

function isDataImage(value) {
  return String(value || '').startsWith('data:image/');
}

function mergeImageOrder(existingOrder, urlImages, uploadedImages) {
  const allImages = uniqueStrings([...urlImages, ...uploadedImages]);
  const ordered = (Array.isArray(existingOrder) ? existingOrder : []).filter((image) => allImages.includes(image));

  allImages.forEach((image) => {
    if (!ordered.includes(image)) {
      ordered.push(image);
    }
  });

  return ordered;
}

function productToForm(product, categories) {
  const category = String(product.category || '').trim();
  const hasCategory = categories.includes(category);

  return {
    name: product.name || '',
    price: product.price != null ? String(product.price) : '',
    oldPrice: product.oldPrice != null ? String(product.oldPrice) : '',
    description: product.description || '',
    category: hasCategory ? category : NEW_CATEGORY_VALUE,
    customCategory: hasCategory ? '' : category,
    brand: product.brand || '',
    imageUrlsText: normalizeProductImages(product).filter((image) => !isDataImage(image)).join('\n'),
    uploadedImages: normalizeProductImages(product).filter((image) => isDataImage(image)),
    stockQuantity: product.stock != null ? String(product.stock) : '0',
    featuresText: Array.isArray(product.features) ? product.features.join(', ') : '',
    colorsText: Array.isArray(product.colors) ? product.colors.join(', ') : '',
    storageOptionsText: Array.isArray(product.storage) ? product.storage.join(', ') : '',
    specsText: JSON.stringify(product.specs || {}, null, 2),
    isActive: product.isActive !== false,
    badge: product.badge || '',
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(file);
  });
}

async function readFilesAsBase64(files) {
  return Promise.all(
    files.map(
      async (file) => {
        const rawImage = await readFileAsDataUrl(file);
        return normalizeProductImageSource(rawImage, PRODUCT_IMAGE_NORMALIZATION_OPTIONS);
      },
    ),
  );
}

export default function AdminProducts() {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priceFromInput, setPriceFromInput] = useState('');
  const [priceToInput, setPriceToInput] = useState('');
  const [appliedPriceRange, setAppliedPriceRange] = useState({ from: '', to: '' });
  const [stockFilters, setStockFilters] = useState(initialStockFilterState);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDescriptionImageUploading, setIsDescriptionImageUploading] = useState(false);
  const [formData, setFormData] = useState(initialFormState);
  const [imageOrder, setImageOrder] = useState([]);
  const [draggedImage, setDraggedImage] = useState('');
  const [isFileDropActive, setIsFileDropActive] = useState(false);
  const [editingProductId, setEditingProductId] = useState(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const selectedStockStatuses = useMemo(
    () => STOCK_FILTERS.filter((item) => stockFilters[item.key]).map((item) => item.key),
    [stockFilters],
  );

  const sortedCategoryOptions = useMemo(() => [...categories].sort((a, b) => a.localeCompare(b, 'uk')), [categories]);
  const urlImages = useMemo(() => splitLineSeparated(formData.imageUrlsText), [formData.imageUrlsText]);
  const previewImages = useMemo(
    () => mergeImageOrder(imageOrder, urlImages, formData.uploadedImages),
    [formData.uploadedImages, imageOrder, urlImages],
  );
  const formVariants = useMemo(() => getFormVariants(formData.specsText), [formData.specsText]);

  const loadCategories = useCallback(async () => {
    try {
      const data = await fetchProductCategories();
      setCategories(data);
      return data;
    } catch {
      setCategories([]);
      return [];
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    function handleCategoriesUpdated() {
      if (isMounted) loadCategories();
    }

    loadCategories();
    window.addEventListener('mobi-luks:categories-updated', handleCategoriesUpdated);

    return () => {
      isMounted = false;
      window.removeEventListener('mobi-luks:categories-updated', handleCategoriesUpdated);
    };
  }, [loadCategories]);

  useEffect(() => {
    if (selectedStockStatuses.length === 0) {
      setProducts([]);
      setTotalPages(1);
      setTotalProducts(0);
      setIsLoading(false);
      setError('');
      return;
    }

    let ignore = false;

    async function loadProducts() {
      setIsLoading(true);
      setError('');
      try {
        const data = await fetchAdminProductsPage({
          searchTerm,
          category: categoryFilter,
          priceFrom: appliedPriceRange.from,
          priceTo: appliedPriceRange.to,
          stockStatuses: selectedStockStatuses,
          page,
          pageSize: PAGE_SIZE,
        });

        if (!ignore) {
          setProducts(data.products);
          setTotalPages(data.totalPages);
          setTotalProducts(data.total);
        }
      } catch (nextError) {
        if (!ignore) {
          setError(nextError?.message || 'Не вдалося завантажити каталог товару');
          setProducts([]);
          setTotalPages(1);
          setTotalProducts(0);
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    const timer = window.setTimeout(loadProducts, 250);
    return () => {
      ignore = true;
      window.clearTimeout(timer);
    };
  }, [appliedPriceRange.from, appliedPriceRange.to, categoryFilter, page, refreshKey, searchTerm, selectedStockStatuses]);

  const closeFormDialog = () => {
    setIsFormOpen(false);
    setEditingProductId(null);
    setFormData(initialFormState);
    setImageOrder([]);
    setDraggedImage('');
    setIsFileDropActive(false);
  };

  const openCreateDialog = () => {
    setEditingProductId(null);
    setFormData(initialFormState);
    setImageOrder([]);
    setDraggedImage('');
    setIsFileDropActive(false);
    setIsFormOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openEditDialog = (product) => {
    const productCategory = String(product.category || '').trim();
    const nextCategories = productCategory && !categories.includes(productCategory)
      ? [...categories, productCategory].sort((a, b) => a.localeCompare(b, 'uk'))
      : categories;

    if (nextCategories !== categories) {
      setCategories(nextCategories);
    }

    setEditingProductId(product.id);
    setFormData(productToForm(product, nextCategories));
    setImageOrder(normalizeProductImages(product));
    setDraggedImage('');
    setIsFormOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFormChange = (event) => {
    const { name, value, type, checked } = event.target;

    if (name === 'stockQuantity') {
      setFormData((prev) => ({
        ...prev,
        stockQuantity: sanitizeWholeNumberInput(value),
      }));
      return;
    }

    if (name === 'imageUrlsText') {
      setFormData((prev) => ({
        ...prev,
        imageUrlsText: value,
      }));
      setImageOrder((prev) => mergeImageOrder(prev, splitLineSeparated(value), formData.uploadedImages));
      return;
    }

    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));
  };

  const handleIncomingImageFiles = async (files) => {
    if (!files.length) return;

    const invalidFile = files.find((file) => !file.type.startsWith('image/'));
    if (invalidFile) {
      toast.error('Оберіть лише файли зображень');
      return;
    }

    try {
      const uploadedImages = await readFilesAsBase64(files);
      const nextUploadedImages = uniqueStrings([...formData.uploadedImages, ...uploadedImages]);
      setFormData((prev) => ({
        ...prev,
        uploadedImages: nextUploadedImages,
      }));
      setImageOrder((prev) => mergeImageOrder(prev, urlImages, nextUploadedImages));
    } catch {
      toast.error('Не вдалося прочитати файли зображень');
    }
  };

  const handleImageUpload = async (event) => {
    const files = Array.from(event.target.files || []);
    await handleIncomingImageFiles(files);
    event.target.value = '';
  };

  const handleDescriptionImageUpload = async (event) => {
    const [file] = Array.from(event.target.files || []);
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Оберіть файл зображення');
      return;
    }

    setIsDescriptionImageUploading(true);
    try {
      const rawImage = await readFileAsDataUrl(file);
      const normalizedImage = await normalizeProductImageSource(rawImage, PRODUCT_IMAGE_NORMALIZATION_OPTIONS);
      const imageUrl = await uploadProductDescriptionImage({
        imageBase64: normalizedImage,
        slugHint: formData.name || 'product',
      });

      if (!imageUrl) throw new Error('empty_image_url');

      setFormData((prev) => ({
        ...prev,
        description: `${prev.description.trimEnd()}${prev.description.trim() ? '\n\n' : ''}![Фото товару](${imageUrl})\n`,
      }));
      toast.success('Фото додано в опис');
    } catch (error) {
      toast.error(error?.message || 'Не вдалося додати фото в опис');
    } finally {
      setIsDescriptionImageUploading(false);
    }
  };

  const handleFileDrop = async (event) => {
    event.preventDefault();
    setIsFileDropActive(false);
    const files = Array.from(event.dataTransfer?.files || []);
    await handleIncomingImageFiles(files);
  };

  const removeUploadedImage = (image) => {
    const nextUploadedImages = formData.uploadedImages.filter((item) => item !== image);
    setFormData((prev) => ({
      ...prev,
      uploadedImages: nextUploadedImages,
    }));
    setImageOrder((prev) => mergeImageOrder(prev.filter((item) => item !== image), urlImages, nextUploadedImages));
  };

  const removeUrlImage = (image) => {
    const nextUrlImages = splitLineSeparated(formData.imageUrlsText).filter((item) => item !== image);
    setFormData((prev) => ({
      ...prev,
      imageUrlsText: nextUrlImages.join('\n'),
    }));
    setImageOrder((prev) => mergeImageOrder(prev.filter((item) => item !== image), nextUrlImages, formData.uploadedImages));
  };

  const moveImage = (fromImage, toImage) => {
    if (!fromImage || !toImage || fromImage === toImage) return;

    setImageOrder((prev) => {
      const ordered = mergeImageOrder(prev, urlImages, formData.uploadedImages);
      const fromIndex = ordered.indexOf(fromImage);
      const toIndex = ordered.indexOf(toImage);
      if (fromIndex === -1 || toIndex === -1) return ordered;

      const next = [...ordered];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const makePrimaryImage = (image) => {
    setImageOrder((prev) => {
      const ordered = mergeImageOrder(prev, urlImages, formData.uploadedImages).filter((item) => item !== image);
      return image ? [image, ...ordered] : ordered;
    });
  };

  const handlePreviewDrop = (targetImage) => {
    if (!draggedImage) return;
    moveImage(draggedImage, targetImage);
    setDraggedImage('');
  };

  const toggleColorsPreset = (preset) => {
    setFormData((prev) => ({
      ...prev,
      colorsText: togglePresetValue(prev.colorsText, preset),
    }));
  };

  const toggleStoragePreset = (preset) => {
    setFormData((prev) => ({
      ...prev,
      storageOptionsText: togglePresetValue(prev.storageOptionsText, preset),
    }));
  };

  const updateVariantField = (variantIndex, field, value) => {
    setFormData((prev) => {
      const specs = parseSpecsText(prev.specsText);
      const variants = Array.isArray(specs.variants) ? [...specs.variants] : [];
      if (!variants[variantIndex]) return prev;

      const numericFields = new Set(['price']);
      const booleanFields = new Set(['inStock']);
      const nextValue = field === 'stockQuantity'
        ? sanitizeWholeNumberInput(value)
        : numericFields.has(field)
          ? Math.max(0, Number(value) || 0)
          : booleanFields.has(field)
            ? Boolean(value)
            : value;
      const nextVariant = {
        ...variants[variantIndex],
        [field]: nextValue,
      };

      if (field === 'image') {
        nextVariant.images = uniqueStrings([value, ...(Array.isArray(nextVariant.images) ? nextVariant.images : [])]);
      }

      if (field === 'inStock') {
        nextVariant.stockQuantity = value ? Math.max(1, Number(nextVariant.stockQuantity ?? nextVariant.stock ?? 0) || 1) : 0;
      }

      variants[variantIndex] = nextVariant;
      return {
        ...prev,
        specsText: stringifySpecs({
          ...specs,
          variants,
        }),
      };
    });
  };

  const handleStockFilterToggle = (key) => {
    setStockFilters((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
    setPage(1);
  };

  const applyFilters = (event) => {
    event?.preventDefault?.();
    setAppliedPriceRange({
      from: priceFromInput.trim(),
      to: priceToInput.trim(),
    });
    setPage(1);
  };

  const resetFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setPriceFromInput('');
    setPriceToInput('');
    setAppliedPriceRange({ from: '', to: '' });
    setStockFilters(initialStockFilterState);
    setPage(1);
  };

  const submitProduct = async (event) => {
    event.preventDefault();

    const name = formData.name.trim();
    const resolvedCategory = formData.category === NEW_CATEGORY_VALUE ? formData.customCategory.trim() : formData.category.trim();
    const price = Number(formData.price);
    const stockQuantity = Number(normalizeWholeNumberInput(formData.stockQuantity));
    const oldPrice = formData.oldPrice === '' ? null : Number(formData.oldPrice);
    const images = previewImages;
    const imageUrls = images.filter((image) => !isDataImage(image));
    const imageBase64s = await Promise.all(
      images
        .filter((image) => isDataImage(image))
        .map(async (image) => {
          try {
            return await normalizeProductImageSource(image, PRODUCT_IMAGE_NORMALIZATION_OPTIONS);
          } catch {
            return image;
          }
        }),
    );

    if (!name) return toast.error('Вкажіть назву товару');
    if (!resolvedCategory) return toast.error('Оберіть або створіть категорію');
    if (!Number.isFinite(price) || price < 0) return toast.error('Вкажіть коректну ціну');
    if (!Number.isFinite(stockQuantity) || stockQuantity < 0) return toast.error('Вкажіть коректну кількість товару');
    if (oldPrice != null && (!Number.isFinite(oldPrice) || oldPrice < 0)) return toast.error('Стара ціна некоректна');

    let specs = {};
    if (formData.specsText.trim()) {
      try {
        specs = JSON.parse(formData.specsText);
      } catch {
        return toast.error('Характеристики мають бути валідним JSON');
      }
    }
    specs = normalizeSpecsForSubmit(specs);

    const payload = {
      name,
      price,
      oldPrice,
      description: formData.description,
      category: resolvedCategory,
      brand: formData.brand,
      images: imageUrls,
      imageBase64s: uniqueStrings(imageBase64s),
      stockQuantity,
      features: splitCommaSeparated(formData.featuresText),
      colors: splitCommaSeparated(formData.colorsText),
      storageOptions: splitCommaSeparated(formData.storageOptionsText),
      specs,
      isActive: formData.isActive,
      badge: formData.badge,
    };

    setIsSaving(true);
    try {
      if (editingProductId) {
        const updatedProduct = await updateAdminProduct(editingProductId, payload);
        if (updatedProduct) {
          setProducts((prev) => prev.map((product) => (
            String(product.id) === String(updatedProduct.id) ? updatedProduct : product
          )));
        }
        toast.success('Товар успішно оновлено');
      } else {
        const createdProduct = await createAdminProduct(payload);
        toast.success('Товар успішно створено');
        if (page !== 1) {
          setPage(1);
        } else if (createdProduct) {
          setProducts((prev) => [createdProduct, ...prev].slice(0, PAGE_SIZE));
          setTotalProducts((prev) => prev + 1);
        }
      }

      if (!categories.includes(resolvedCategory)) {
        setCategories((prev) => [...prev, resolvedCategory].sort((a, b) => a.localeCompare(b, 'uk')));
      }
      window.dispatchEvent(new CustomEvent('mobi-luks:categories-updated'));

      setRefreshKey((prev) => prev + 1);
      closeFormDialog();
    } catch (nextError) {
      toast.error(nextError?.message || 'Помилка збереження товару');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteProduct = async (product) => {
    const confirmed = window.confirm(`Видалити товар "${product.name}" назавжди? Старі замовлення залишаться, але без прив'язки до цього товару.`);
    if (!confirmed) return;

    try {
      await deleteAdminProduct(product.id);
      toast.success('Товар видалено');
      if (products.length === 1 && page > 1) {
        setPage((prev) => prev - 1);
      } else {
        setRefreshKey((prev) => prev + 1);
      }
      if (editingProductId === product.id) closeFormDialog();
      window.dispatchEvent(new CustomEvent('mobi-luks:categories-updated'));
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося видалити товар');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Каталог товару</h1>
          <p className="text-zinc-500">Редагування фото, назви, категорії, ціни, кількості та інших параметрів товару.</p>
        </div>
        <Button className="gap-2 bg-orange-600 text-white hover:bg-orange-700" onClick={openCreateDialog}>
          <Plus className="h-4 w-4" /> Додати товар
        </Button>
      </div>

      {isFormOpen ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-zinc-900">{editingProductId ? 'Редагувати товар' : 'Новий товар'}</h2>
            <Button variant="ghost" size="icon" onClick={closeFormDialog}>
              <X className="h-4 w-4" />
            </Button>
          </div>

          <form className="space-y-4" onSubmit={submitProduct}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Input name="name" placeholder="Назва товару" value={formData.name} onChange={handleFormChange} />
              <Input name="brand" placeholder="Бренд" value={formData.brand} onChange={handleFormChange} />

              <div className="space-y-2">
                <label className="text-sm text-zinc-700">Категорія</label>
                <select
                  name="category"
                  value={formData.category}
                  onChange={handleFormChange}
                  className="h-10 w-full rounded-md border border-zinc-200 bg-white px-3 text-sm"
                >
                  <option value="">Оберіть категорію</option>
                  {sortedCategoryOptions.map((category) => (
                    <option key={category} value={category}>
                      {formatCategoryLabel(category)}
                    </option>
                  ))}
                  <option value={NEW_CATEGORY_VALUE}>+ Нова категорія</option>
                </select>
                {formData.category === NEW_CATEGORY_VALUE ? (
                  <Input
                    name="customCategory"
                    placeholder="Назва нової категорії"
                    value={formData.customCategory}
                    onChange={handleFormChange}
                  />
                ) : null}
              </div>

              <Input name="badge" placeholder="Бейдж, наприклад New або -10%" value={formData.badge} onChange={handleFormChange} />
              <Input name="price" placeholder="Ціна" type="number" min="0" step="0.01" value={formData.price} onChange={handleFormChange} />
              <Input
                name="oldPrice"
                placeholder="Стара ціна (необов'язково)"
                type="number"
                min="0"
                step="0.01"
                value={formData.oldPrice}
                onChange={handleFormChange}
              />
              <Input
                name="stockQuantity"
                placeholder="Кількість товару"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={formData.stockQuantity}
                onChange={handleFormChange}
                onBlur={() => setFormData((prev) => ({ ...prev, stockQuantity: normalizeWholeNumberInput(prev.stockQuantity) }))}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Input name="colorsText" placeholder="Кольори через кому" value={formData.colorsText} onChange={handleFormChange} />
                <div className="flex flex-wrap gap-2">
                  {COLOR_PRESETS.map((preset) => {
                    const selected = splitCommaSeparated(formData.colorsText).includes(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => toggleColorsPreset(preset)}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-orange-500 bg-orange-50 text-orange-700'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Input name="storageOptionsText" placeholder="Пам'ять через кому" value={formData.storageOptionsText} onChange={handleFormChange} />
                <div className="flex flex-wrap gap-2">
                  {STORAGE_PRESETS.map((preset) => {
                    const selected = splitCommaSeparated(formData.storageOptionsText).includes(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => toggleStoragePreset(preset)}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-orange-500 bg-orange-50 text-orange-700'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Input name="featuresText" placeholder="Особливості через кому" value={formData.featuresText} onChange={handleFormChange} />
              <div className="flex h-10 items-center gap-3 rounded-md border border-zinc-200 px-3">
                <input id="isActive" name="isActive" type="checkbox" checked={formData.isActive} onChange={handleFormChange} />
                <label htmlFor="isActive" className="cursor-pointer text-sm text-zinc-700">Показувати товар у каталозі</label>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <label className="text-sm text-zinc-700">Опис товару</label>
                <label className="inline-flex cursor-pointer items-center justify-center rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-sm font-medium text-orange-700 transition hover:bg-orange-100">
                  {isDescriptionImageUploading ? 'Завантаження...' : 'Додати фото в опис'}
                  <input type="file" accept="image/*" className="hidden" onChange={handleDescriptionImageUpload} disabled={isDescriptionImageUploading} />
                </label>
              </div>
              <textarea
                name="description"
                className="min-h-32 w-full rounded-md border border-zinc-200 p-3 text-sm"
                placeholder={'Опис товару\n\nЩоб вставити фото вручну: ![Фото товару](/uploads/products/photo.jpg)'}
                value={formData.description}
                onChange={handleFormChange}
              />
              <p className="text-xs text-zinc-500">
                Фото в описі зберігається як Markdown: ![Фото товару](/uploads/products/photo.jpg)
              </p>
            </div>
            <textarea
              name="specsText"
              className="min-h-24 w-full rounded-md border border-zinc-200 p-3 font-mono text-sm"
              placeholder='Характеристики JSON, наприклад {"ram":"8GB","camera":"48MP"}'
              value={formData.specsText}
              onChange={handleFormChange}
            />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="space-y-2">
                <label className="text-sm text-zinc-700">Посилання на фото</label>
                <textarea
                  name="imageUrlsText"
                  className="min-h-28 w-full rounded-md border border-zinc-200 p-3 text-sm"
                  placeholder={'Кожне посилання з нового рядка\nhttps://site.com/photo-1.jpg\nhttps://site.com/photo-2.jpg'}
                  value={formData.imageUrlsText}
                  onChange={handleFormChange}
                />
                <p className="text-xs text-zinc-500">Можна вставити кілька URL. Порядок фото можна змінювати нижче.</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm text-zinc-700">Завантажити фото</label>
                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    setIsFileDropActive(true);
                  }}
                  onDragLeave={() => setIsFileDropActive(false)}
                  onDrop={handleFileDrop}
                  className={`rounded-lg border-2 border-dashed p-4 transition ${
                    isFileDropActive ? 'border-orange-400 bg-orange-50/70' : 'border-zinc-300 bg-zinc-50'
                  }`}
                >
                  <Input type="file" accept="image/*" multiple onChange={handleImageUpload} />
                  <p className="mt-2 text-xs text-zinc-500">Можна вибрати одразу кілька файлів або перетягнути їх сюди мишкою.</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-sm text-zinc-700">Прев’ю фото ({previewImages.length})</label>
              <p className="text-xs text-zinc-500">Перетягніть картки мишкою, щоб змінити порядок. Перше фото буде головним.</p>
              {previewImages.length ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {previewImages.map((image, index) => {
                    const isUploaded = formData.uploadedImages.includes(image);
                    return (
                      <div
                        key={`${image}-${index}`}
                        draggable
                        onDragStart={() => setDraggedImage(image)}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={() => handlePreviewDrop(image)}
                        onDragEnd={() => setDraggedImage('')}
                        className={`relative overflow-hidden rounded-lg border bg-zinc-50 transition ${
                          draggedImage === image ? 'border-orange-400 ring-2 ring-orange-200' : 'border-zinc-200'
                        }`}
                      >
                        <img src={image} alt={`Фото ${index + 1}`} className="h-28 w-full object-cover" />
                        <div className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                          {index === 0 ? 'Головне' : `Фото ${index + 1}`}
                        </div>
                        {index !== 0 ? (
                          <button
                            type="button"
                            onClick={() => makePrimaryImage(image)}
                            className="absolute bottom-2 left-2 rounded-full bg-white/90 px-2 py-1 text-[11px] font-medium text-zinc-800 transition hover:bg-white"
                          >
                            Зробити головним
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => (isUploaded ? removeUploadedImage(image) : removeUrlImage(image))}
                          className="absolute right-2 top-2 rounded-full bg-black/70 p-1 text-white transition hover:bg-black"
                          aria-label="Видалити фото"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex h-28 items-center justify-center rounded-lg border border-dashed border-zinc-300 text-sm text-zinc-500">
                  Додайте хоча б одне фото або кілька фото товару
                </div>
              )}
            </div>

            {formVariants.length ? (
              <div className="space-y-3 rounded-xl border border-orange-100 bg-orange-50/30 p-4">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">Фото для кольорів і памʼяті</h3>
                  <p className="text-xs text-zinc-500">
                    Спочатку додайте фото в загальну галерею вище, потім виберіть потрібне фото для кожної варіації.
                  </p>
                </div>
                <div className="space-y-3">
                  {formVariants.map((variant, index) => (
                    <div key={variant.sku || `${variant.color}-${variant.storage}-${index}`} className="grid gap-3 rounded-lg border border-zinc-200 bg-white p-3 lg:grid-cols-[120px_1fr_1fr_1fr]">
                      <div className="flex h-24 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 p-2">
                        {variant.image ? (
                          <img src={variant.image} alt={variant.name || 'Фото варіації'} className="product-image-contain-sm mix-blend-multiply" />
                        ) : (
                          <ImageIcon className="h-6 w-6 text-zinc-400" />
                        )}
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs font-medium text-zinc-500">Варіація</label>
                        <Input value={variant.name || ''} onChange={(event) => updateVariantField(index, 'name', event.target.value)} placeholder="Назва варіації" />
                        <div className="grid grid-cols-2 gap-2">
                          <Input value={variant.color || ''} onChange={(event) => updateVariantField(index, 'color', event.target.value)} placeholder="Колір" />
                          <Input value={variant.storage || ''} onChange={(event) => updateVariantField(index, 'storage', event.target.value)} placeholder="Памʼять" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs font-medium text-zinc-500">Ціна / SKU</label>
                        <Input type="number" min="0" step="0.01" value={variant.price ?? ''} onChange={(event) => updateVariantField(index, 'price', event.target.value)} placeholder="Ціна" />
                        <Input value={variant.sku || ''} onChange={(event) => updateVariantField(index, 'sku', event.target.value)} placeholder="SKU варіації" />
                        <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                          <Input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={variant.stockQuantity ?? variant.stock ?? ''}
                            onChange={(event) => updateVariantField(index, 'stockQuantity', event.target.value)}
                            onBlur={(event) => updateVariantField(index, 'stockQuantity', normalizeWholeNumberInput(event.target.value))}
                            placeholder="Кількість"
                          />
                          <label className="flex h-10 items-center gap-2 rounded-md border border-zinc-200 px-3 text-sm text-zinc-700">
                            <input
                              type="checkbox"
                              checked={variant.inStock !== false && Number(variant.stockQuantity ?? variant.stock ?? 0) > 0}
                              onChange={(event) => updateVariantField(index, 'inStock', event.target.checked)}
                            />
                            Є
                          </label>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs font-medium text-zinc-500">Фото варіації</label>
                        <select
                          value={variant.image || ''}
                          onChange={(event) => updateVariantField(index, 'image', event.target.value)}
                          className="h-10 w-full rounded-md border border-zinc-200 bg-white px-3 text-sm"
                        >
                          <option value="">Без окремого фото</option>
                          {previewImages.map((image, imageIndex) => (
                            <option key={`${image}-${imageIndex}`} value={image}>
                              {imageIndex === 0 ? 'Головне фото' : `Фото ${imageIndex + 1}`}
                            </option>
                          ))}
                        </select>
                        <Input value={variant.image || ''} onChange={(event) => updateVariantField(index, 'image', event.target.value)} placeholder="/uploads/products/photo.jpg або URL" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex gap-3">
              <Button type="submit" disabled={isSaving} className="bg-orange-600 text-white hover:bg-orange-700">
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingProductId ? 'Зберегти зміни' : 'Створити товар'}
              </Button>
              <Button type="button" variant="outline" onClick={closeFormDialog}>
                Скасувати
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
        <div className="space-y-4 border-b border-zinc-200 p-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
            <div className="relative max-w-xl flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <Input
                placeholder="Пошук по каталогу..."
                className="bg-zinc-50 pl-9"
                value={searchTerm}
                onChange={(event) => {
                  setSearchTerm(event.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="text-sm text-zinc-500">Усього: {totalProducts}</div>
          </div>

          <form className="grid grid-cols-1 gap-4 xl:grid-cols-[1.2fr_1fr_1fr_auto]" onSubmit={applyFilters}>
            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-700">Категорія</label>
              <select
                value={categoryFilter}
                onChange={(event) => {
                  setCategoryFilter(event.target.value);
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-3 text-sm"
              >
                <option value="all">Усі категорії</option>
                {sortedCategoryOptions.map((category) => (
                  <option key={category} value={category}>
                    {formatCategoryLabel(category)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-700">Діапазон цін</label>
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" min="0" placeholder="Від" value={priceFromInput} onChange={(event) => setPriceFromInput(event.target.value)} />
                <Input type="number" min="0" placeholder="До" value={priceToInput} onChange={(event) => setPriceToInput(event.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-700">Наявність</label>
              <div className="flex flex-wrap gap-3 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2">
                {STOCK_FILTERS.map((filterItem) => (
                  <label key={filterItem.key} className="inline-flex items-center gap-2 text-sm text-zinc-700">
                    <input type="checkbox" checked={stockFilters[filterItem.key]} onChange={() => handleStockFilterToggle(filterItem.key)} />
                    <span>{filterItem.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-end gap-2">
              <Button type="submit" className="bg-orange-500 text-white hover:bg-orange-600">
                Застосувати
              </Button>
              <Button type="button" variant="outline" onClick={resetFilters}>
                Скинути
              </Button>
            </div>
          </form>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin text-orange-600" />
          </div>
        ) : error ? (
          <div className="py-12 text-center">
            <p className="font-medium text-red-600">{error}</p>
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
                  <TableHead>Кількість</TableHead>
                  <TableHead>Наявність</TableHead>
                  <TableHead className="w-[80px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-md border border-zinc-200 bg-zinc-50 p-1">
                        {product.image ? (
                            <img src={product.image} alt={product.name} className="product-image-contain-sm mix-blend-multiply" />
                        ) : (
                          <ImageIcon className="h-5 w-5 text-zinc-400" />
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-zinc-900">{product.name}</div>
                      <div className="text-xs text-zinc-500">{product.brand || 'Без бренду'}</div>
                    </TableCell>
                    <TableCell className="text-zinc-500">{formatCategoryLabel(product.category)}</TableCell>
                    <TableCell>
                      <div className="font-medium text-zinc-900">{formatUAH(product.price)}</div>
                      {product.oldPrice ? <div className="text-xs text-zinc-400 line-through">{formatUAH(product.oldPrice)}</div> : null}
                    </TableCell>
                    <TableCell className="font-medium text-zinc-900">{product.stock}</TableCell>
                    <TableCell>{getStockBadge(product.stock, product.isActive)}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" className="h-8 w-8 p-0" />}>
                          <span className="sr-only">Відкрити меню</span>
                          <MoreHorizontal className="h-4 w-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Дії</DropdownMenuLabel>
                          <DropdownMenuItem className="cursor-pointer" onClick={() => openEditDialog(product)}>
                            <Edit className="mr-2 h-4 w-4" /> Редагувати
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="cursor-pointer text-red-600 focus:bg-red-50 focus:text-red-600"
                            onClick={() => handleDeleteProduct(product)}
                          >
                            <Trash2 className="mr-2 h-4 w-4" /> Видалити товар
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}

                {products.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-zinc-500">
                      Товари не знайдені
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>

            <PaginationControls
              page={page}
              totalPages={totalPages}
              onPageChange={(nextPage) => {
                setPage(nextPage);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="p-4"
            />
          </>
        )}
      </div>
    </div>
  );
}
