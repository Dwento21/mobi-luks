/**
 * Потоковий розбір файлів обміну 1С у форматі CommerceML 2.x.
 *   - import.xml: класифікатор (групи) та товари;
 *   - offers.xml: склади, ціни та залишки по пропозиціях (товар або товар#характеристика).
 * Потокове читання потрібне, бо offers.xml для 35 000 товарів сягає сотень мегабайт.
 */
import sax from 'sax';

function createParser(handlers) {
  const parser = sax.parser(true, { trim: false, normalize: false });
  const path = [];
  const texts = [];

  parser.onopentag = (node) => {
    path.push(node.name);
    texts.push('');
    handlers.open?.(node, path);
  };
  parser.ontext = (text) => {
    if (texts.length) texts[texts.length - 1] += text;
  };
  parser.oncdata = parser.ontext;
  parser.onclosetag = () => {
    const text = (texts.pop() || '').trim();
    handlers.close?.(path[path.length - 1], text, path);
    path.pop();
  };
  return parser;
}

async function feed(parser, stream) {
  for await (const chunk of stream) {
    parser.write(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
  }
  parser.close();
}

function parent(path, level = 1) {
  return path[path.length - 1 - level];
}

/** import.xml -> { onlyChanges, groups: Map(id -> {id,name,parentId}), products: [...] } */
export async function parseImportXml(stream) {
  const result = { onlyChanges: false, groups: new Map(), products: [] };
  const groupStack = [];
  let product = null;

  const parser = createParser({
    open(node, path) {
      const name = node.name;
      if (name === 'Каталог') {
        result.onlyChanges = String(node.attributes['СодержитТолькоИзменения']) === 'true';
      } else if (name === 'Группа' && path.includes('Классификатор')) {
        groupStack.push({ id: '', name: '', parentId: groupStack.at(-1)?.id || null });
      } else if (name === 'Товар' && parent(path) === 'Товары') {
        product = { id: '', code: '', article: '', name: '', description: '', groupId: '' };
      }
    },
    close(name, text, path) {
      if (groupStack.length && path.includes('Классификатор')) {
        const group = groupStack.at(-1);
        if (name === 'Ид' && parent(path) === 'Группа') group.id = text;
        else if (name === 'Наименование' && parent(path) === 'Группа') group.name = text;
        else if (name === 'Группа') {
          groupStack.pop();
          if (group.id) result.groups.set(group.id, group);
        }
        return;
      }

      if (!product) return;
      if (name === 'Товар') {
        if (product.id) result.products.push(product);
        product = null;
      } else if (parent(path) === 'Товар') {
        if (name === 'Ид') product.id = text;
        else if (name === 'Код') product.code = text;
        else if (name === 'Артикул') product.article = text;
        else if (name === 'Наименование') product.name = text;
        else if (name === 'Описание') product.description = text;
      } else if (name === 'Ид' && parent(path) === 'Группы' && parent(path, 2) === 'Товар') {
        product.groupId = product.groupId || text;
      }
    },
  });

  await feed(parser, stream);
  return result;
}

/**
 * offers.xml. Для кожної пропозиції викликає onOffer({ ref, name, price, quantity, stocks }).
 * Повертає { onlyChanges, warehouses: Map(id -> name), offers: кількість }.
 */
export async function parseOffersXml(stream, onOffer) {
  const result = { onlyChanges: false, warehouses: new Map(), offers: 0 };
  let warehouse = null;
  let offer = null;
  let price = null;

  const parser = createParser({
    open(node, path) {
      const name = node.name;
      if (name === 'ПакетПредложений') {
        result.onlyChanges = String(node.attributes['СодержитТолькоИзменения']) === 'true';
      } else if (name === 'Склад' && parent(path) === 'Склады') {
        warehouse = { id: '', name: '' };
      } else if (name === 'Предложение' && parent(path) === 'Предложения') {
        offer = { ref: '', name: '', price: null, quantity: 0, stocks: [] };
      } else if (name === 'Цена' && offer) {
        price = { value: null };
      } else if (name === 'Склад' && offer && parent(path) === 'Предложение') {
        offer.stocks.push({
          warehouseId: String(node.attributes['ИдСклада'] || ''),
          quantity: Number(String(node.attributes['КоличествоНаСкладе'] || '0').replace(',', '.')) || 0,
        });
      }
    },
    close(name, text, path) {
      if (warehouse) {
        if (name === 'Ид' && parent(path) === 'Склад') warehouse.id = text;
        else if (name === 'Наименование' && parent(path) === 'Склад') warehouse.name = text;
        else if (name === 'Склад') {
          if (warehouse.id) result.warehouses.set(warehouse.id, warehouse.name);
          warehouse = null;
        }
        return;
      }

      if (!offer) return;
      if (name === 'Предложение') {
        result.offers += 1;
        onOffer(offer);
        offer = null;
      } else if (parent(path) === 'Предложение') {
        if (name === 'Ид') offer.ref = text;
        else if (name === 'Наименование') offer.name = text;
        else if (name === 'Количество') offer.quantity = Number(text.replace(',', '.')) || 0;
      } else if (price && name === 'ЦенаЗаЕдиницу') {
        price.value = Number(text.replace(',', '.'));
      } else if (name === 'Цена' && price) {
        // беремо першу валідну ціну (у 1С налаштований один тип ціни)
        if (offer.price == null && Number.isFinite(price.value)) offer.price = price.value;
        price = null;
      }
    },
  });

  await feed(parser, stream);
  return result;
}
