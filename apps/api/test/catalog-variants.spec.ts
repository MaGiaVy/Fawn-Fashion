import { HttpStatus } from '@nestjs/common';
import { AttributesService } from '../src/catalog/attributes.service';
import { CategoriesService } from '../src/catalog/categories.service';
import { ProductsService } from '../src/catalog/products.service';
import { WishlistService } from '../src/catalog/wishlist.service';
import { BusinessException } from '../src/common/api-response';
import { buildAttributeSignature, normalizeSku } from '../src/common/vietnamese';
import type { PrismaService } from '../src/prisma/prisma.service';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';

describe('Catalog Variants, Categories, Attributes, Cloudinary Signed Upload & Wishlist', () => {
  const storage = new CloudinaryStorageAdapter();

  describe('attribute_signature & SKU normalization (3 variant shapes)', () => {
    it('builds canonical attribute_signature for Color+Size, Color-only, and Default variant', () => {
      const colorId = '01950000-0000-7000-8000-000000000201';
      const sizeId = '01950000-0000-7000-8000-000000000302';

      // Case (a): Color + Size — order-independent
      expect(buildAttributeSignature([colorId, sizeId])).toBe(`${colorId}|${sizeId}`);
      expect(buildAttributeSignature([sizeId, colorId])).toBe(`${colorId}|${sizeId}`);

      // Case (b): Color only
      expect(buildAttributeSignature([colorId])).toBe(colorId);

      // Case (c): Single default variant
      expect(buildAttributeSignature([])).toBe('DEFAULT');
      expect(buildAttributeSignature(undefined)).toBe('DEFAULT');
    });

    it('normalizes SKU to uppercase trimmed format', () => {
      expect(normalizeSku('  fw-blz-01-cat-m  ')).toBe('FW-BLZ-01-CAT-M');
    });
  });

  describe('ProductsService edge cases (duplicate SKU, signature, ACTIVE create, brand search_text, variant rules)', () => {
    function makeMockCategories() {
      return {
        findById: jest.fn().mockResolvedValue({
          id: 'cat-1',
          name: 'Blazer',
          slug: 'blazer',
          isActive: true,
          materializedPath: '/cat-1/',
        }),
        isCategoryChainActive: jest.fn().mockResolvedValue(true),
        getBreadcrumb: jest.fn().mockResolvedValue([{ id: 'cat-1', name: 'Blazer', slug: 'blazer' }]),
      } as unknown as CategoriesService;
    }

    function makeMockPrisma(overrides: Record<string, unknown> = {}) {
      return {
        brand: {
          findFirst: jest.fn().mockResolvedValue({ id: 'brand-1', name: 'Fawn Atelier' }),
        },
        product: {
          findFirst: jest.fn().mockResolvedValue(null),
          update: jest.fn(),
        },
        productVariant: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          count: jest.fn().mockResolvedValue(0),
        },
        attributeValue: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        ...overrides,
      } as unknown as PrismaService;
    }

    it('rejects creating Product directly with status ACTIVE (UC-PRD-01 E2 -> 400)', async () => {
      const service = new ProductsService(makeMockPrisma(), makeMockCategories(), storage);

      await expect(
        service.create({
          name: 'Blazer Xuất Bản Ngay',
          style_code: 'FW-ACT-01',
          category_id: 'cat-1',
          base_price: 2_000_000,
          status: 'ACTIVE',
        }),
      ).rejects.toMatchObject({
        errorCode: 'PRODUCT_PUBLISH_PRECONDITION_FAILED',
      });
    });

    it('includes brand.name in search_text on Product create (FR-SRC-01)', async () => {
      let capturedSearchText = '';
      const tx = {
        product: {
          create: jest.fn().mockImplementation(({ data }: { data: { searchText: string } }) => {
            capturedSearchText = data.searchText;
            return Promise.resolve({ id: 'p-new' });
          }),
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            id: 'p-new',
            styleCode: 'FW-BR-01',
            slug: 'blazer-moi',
            status: 'DRAFT',
            basePrice: 2_000_000n,
            baseCompareAtPrice: null,
            minPrice: 2_000_000n,
            maxPrice: 2_000_000n,
            variants: [],
          }),
        },
        productVariant: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      const prisma = makeMockPrisma({
        $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)),
      });
      const service = new ProductsService(prisma, makeMockCategories(), storage);

      await service.create({
        name: 'Blazer Mới',
        style_code: 'FW-BR-01',
        category_id: 'cat-1',
        brand_id: 'brand-1',
        base_price: 2_000_000,
      });

      expect(capturedSearchText).toContain('fawn atelier');
    });

    it('rejects duplicate SKU within the same product payload (409 SKU_ALREADY_EXISTS)', async () => {
      const service = new ProductsService(makeMockPrisma(), makeMockCategories(), storage);

      await expect(
        service.create({
          name: 'Áo Blazer Dạ Cát',
          style_code: 'FW-BLZ-99',
          category_id: 'cat-1',
          base_price: 2_450_000,
          variants: [
            { sku: 'FW-BLZ-99-DEN-M', attribute_value_ids: ['c1', 's1'] },
            { sku: 'fw-blz-99-den-m', attribute_value_ids: ['c1', 's2'] },
          ],
        }),
      ).rejects.toMatchObject({
        errorCode: 'SKU_ALREADY_EXISTS',
      });
    });

    it('rejects duplicate SKU already existing in database (409 SKU_ALREADY_EXISTS)', async () => {
      const prisma = makeMockPrisma({
        productVariant: {
          findMany: jest.fn().mockResolvedValue([{ sku: 'FW-BLZ-01-CAT-M' }]),
        },
      });
      const service = new ProductsService(prisma, makeMockCategories(), storage);

      await expect(
        service.create({
          name: 'Blazer Mới',
          style_code: 'FW-BLZ-88',
          category_id: 'cat-1',
          base_price: 2_000_000,
          variants: [{ sku: 'FW-BLZ-01-CAT-M', attribute_value_ids: [] }],
        }),
      ).rejects.toMatchObject({
        errorCode: 'SKU_ALREADY_EXISTS',
      });
    });

    it('rejects duplicate attribute_signature regardless of attribute_value_ids order', async () => {
      const service = new ProductsService(makeMockPrisma(), makeMockCategories(), storage);

      await expect(
        service.create({
          name: 'Blazer Trùng Tổ Hợp',
          style_code: 'FW-BLZ-77',
          category_id: 'cat-1',
          base_price: 2_000_000,
          variants: [
            { sku: 'FW-BLZ-77-1', attribute_value_ids: ['color-den', 'size-m'] },
            { sku: 'FW-BLZ-77-2', attribute_value_ids: ['size-m', 'color-den'] },
          ],
        }),
      ).rejects.toMatchObject({
        errorCode: 'SKU_ALREADY_EXISTS',
      });
    });

    it('blocks publishing Product to ACTIVE when missing primary image (BR-PRD-07)', async () => {
      const prisma = makeMockPrisma({
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'prod-1',
            categoryId: 'cat-1',
            status: 'DRAFT',
            images: [],
            variants: [{ id: 'v1', isActive: true }],
          }),
        },
      });
      const service = new ProductsService(prisma, makeMockCategories(), storage);

      await expect(service.changeStatus('prod-1', 'ACTIVE')).rejects.toMatchObject({
        errorCode: 'PRODUCT_PUBLISH_PRECONDITION_FAILED',
      });
    });

    it('blocks direct transition ARCHIVED -> ACTIVE (BR-PRD-09)', async () => {
      const prisma = makeMockPrisma({
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'prod-1',
            categoryId: 'cat-1',
            status: 'ARCHIVED',
            images: [{ isPrimary: true }],
            variants: [{ id: 'v1', isActive: true }],
          }),
        },
      });
      const service = new ProductsService(prisma, makeMockCategories(), storage);

      await expect(service.changeStatus('prod-1', 'ACTIVE')).rejects.toMatchObject({
        errorCode: 'ORDER_INVALID_TRANSITION',
      });
    });

    it('blocks disabling the last active variant on an ACTIVE product (§2.9)', async () => {
      const prisma = makeMockPrisma({
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'prod-1',
            status: 'ACTIVE',
            basePrice: 2_000_000n,
            baseCompareAtPrice: null,
          }),
        },
        productVariant: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'var-1',
            productId: 'prod-1',
            sku: 'FW-01-DEF',
            priceOverride: null,
            compareAtPriceOverride: null,
            isActive: true,
          }),
          count: jest.fn().mockResolvedValue(0),
        },
      });
      const service = new ProductsService(prisma, makeMockCategories(), storage);

      await expect(
        service.updateVariant('prod-1', 'var-1', { is_active: false }),
      ).rejects.toMatchObject({
        errorCode: 'PRODUCT_PUBLISH_PRECONDITION_FAILED',
      });
    });

    it('rejects compare_at_price_override < base_price even when price_override is omitted (BR-PRD-05)', async () => {
      const prisma = makeMockPrisma({
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'prod-1',
            status: 'DRAFT',
            basePrice: 2_000_000n,
            baseCompareAtPrice: null,
          }),
        },
        productVariant: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'var-1',
            productId: 'prod-1',
            sku: 'FW-01-DEF',
            priceOverride: null,
            compareAtPriceOverride: null,
            isActive: true,
          }),
        },
      });
      const service = new ProductsService(prisma, makeMockCategories(), storage);

      await expect(
        service.updateVariant('prod-1', 'var-1', { compare_at_price_override: 1_500_000 }),
      ).rejects.toMatchObject({
        errorCode: 'VALIDATION_ERROR',
      });
    });
  });

  describe('ProductsService hard delete (Issue #5 fix)', () => {
    it('hard-deletes product and its variants (no soft-archive)', async () => {
      const tx = {
        productVariant: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
        product: { delete: jest.fn().mockResolvedValue({ id: 'prod-1' }) },
      };
      const prisma = {
        product: {
          findFirst: jest.fn().mockResolvedValue({ id: 'prod-1' }),
        },
        $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as PrismaService;

      const service = new ProductsService(prisma, {} as unknown as CategoriesService, storage);
      await expect(service.softDeleteProduct('prod-1')).resolves.toEqual({
        deleted: true,
        id: 'prod-1',
      });
      expect(tx.productVariant.deleteMany).toHaveBeenCalledWith({ where: { productId: 'prod-1' } });
      expect(tx.product.delete).toHaveBeenCalledWith({ where: { id: 'prod-1' } });
    });
  });

  describe('CategoriesService sibling uniqueness, cycle protection & delete dependency guard', () => {
    it('rejects duplicate category name under the same parent_id (§3.5)', async () => {
      const prisma = {
        category: {
          findFirst: jest.fn().mockResolvedValueOnce({ id: 'existing-sibling' }),
        },
      } as unknown as PrismaService;

      const service = new CategoriesService(prisma);
      await expect(
        service.create({ name: 'Blazer', parent_id: 'parent-1' }),
      ).rejects.toMatchObject({
        errorCode: 'VALIDATION_ERROR',
      });
    });

    it('blocks moving a category into its own descendant (BR-CAT-01)', async () => {
      const catA = { id: 'cat-a', name: 'Nam', parentId: null, slug: 'nam', level: 0, materializedPath: '/cat-a/' };
      const catC = { id: 'cat-c', name: 'Áo thun', parentId: 'cat-b', slug: 'ao-thun', level: 2, materializedPath: '/cat-a/cat-b/cat-c/' };
      const prisma = {
        category: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(catA) // existing
            .mockResolvedValueOnce(null) // sibling name check
            .mockResolvedValueOnce(catC), // newParent
          findMany: jest.fn().mockResolvedValue([catA, catC]),
        },
      } as unknown as PrismaService;

      const service = new CategoriesService(prisma);
      await expect(service.update('cat-a', { parent_id: 'cat-c' })).rejects.toMatchObject({
        errorCode: 'CATEGORY_CYCLE_DETECTED',
      });
    });

    it('blocks deleting a category that still has products (BR-CAT-05 -> 409)', async () => {
      const prisma = {
        category: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cat-1', deletedAt: null }),
          count: jest.fn().mockResolvedValue(0),
        },
        product: {
          count: jest.fn().mockResolvedValue(1),
        },
      } as unknown as PrismaService;

      const service = new CategoriesService(prisma);
      await expect(service.remove('cat-1')).rejects.toMatchObject({
        errorCode: 'CATEGORY_HAS_DEPENDENCIES',
      });
    });

    it('hard-deletes category when it has no children and no products (BR-CAT-05/06)', async () => {
      const prisma = {
        category: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cat-1', deletedAt: null }),
          count: jest.fn().mockResolvedValue(0),
          delete: jest.fn().mockResolvedValue({ id: 'cat-1' }),
        },
        product: {
          count: jest.fn().mockResolvedValue(0),
        },
      } as unknown as PrismaService;

      const service = new CategoriesService(prisma);
      await expect(service.remove('cat-1')).resolves.toEqual({ deleted: true, id: 'cat-1' });
      expect(prisma.category.delete).toHaveBeenCalledWith({ where: { id: 'cat-1' } });
    });
  });

  describe('AttributesService PATCH & snake_case serialization', () => {
    it('returns snake_case fields on updateAttributeValue and supports deactivating values', async () => {
      const now = new Date();
      const prisma = {
        attribute: {
          findUnique: jest.fn().mockResolvedValue({ id: 'attr-1', displayType: 'COLOR_SWATCH' }),
        },
        attributeValue: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'val-1',
            attributeId: 'attr-1',
            value: 'Đen',
            slug: 'den',
            code: 'DEN',
            hexColor: '#000000',
            sortOrder: 1,
            isActive: true,
            createdAt: now,
          }),
          update: jest.fn().mockResolvedValue({
            id: 'val-1',
            attributeId: 'attr-1',
            value: 'Đen Tuyền',
            slug: 'den',
            code: 'DEN',
            hexColor: '#0E0E0E',
            sortOrder: 1,
            isActive: false,
            createdAt: now,
          }),
        },
      } as unknown as PrismaService;

      const service = new AttributesService(prisma);
      const res = await service.updateAttributeValue('attr-1', 'val-1', {
        value: 'Đen Tuyền',
        hex_color: '#0E0E0E',
        is_active: false,
      });

      expect(res.hex_color).toBe('#0E0E0E');
      expect(res.is_active).toBe(false);
      expect('hexColor' in res).toBe(false);
    });
  });

  describe('CloudinaryStorageAdapter signed direct upload validation & fail-fast config', () => {
    it('returns valid signed params for allowed folder, MIME, and size without touching file bytes', () => {
      const res = storage.createUploadSignature({
        folder: 'products',
        mimeType: 'image/webp',
        fileSizeBytes: 1_200_000,
        productId: '01950000-0000-7000-8000-000000001001',
      });

      expect(res.upload_url).toContain('https://api.cloudinary.com/v1_1/');
      expect(res.folder).toBe('fawn/products/01950000-0000-7000-8000-000000001001');
      expect(res.signature).toMatch(/^[a-f0-9]{40}$/);
      expect(res.allowed_formats).toEqual(['jpg', 'jpeg', 'png', 'webp']);
    });

    it('fails fast in production when Cloudinary credentials are missing (security_spec.md §8)', () => {
      const prevEnv = process.env.NODE_ENV;
      const prevSecret = process.env.CLOUDINARY_API_SECRET;
      process.env.NODE_ENV = 'production';
      delete process.env.CLOUDINARY_API_SECRET;
      try {
        expect(() =>
          storage.createUploadSignature({
            folder: 'products',
            mimeType: 'image/webp',
            fileSizeBytes: 500_000,
          }),
        ).toThrow(BusinessException);
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevSecret !== undefined) process.env.CLOUDINARY_API_SECRET = prevSecret;
      }
    });

    it('rejects disallowed MIME type and oversized files', () => {
      expect(() =>
        storage.createUploadSignature({
          folder: 'products',
          mimeType: 'application/pdf',
          fileSizeBytes: 100_000,
        }),
      ).toThrow(BusinessException);

      expect(() =>
        storage.createUploadSignature({
          folder: 'products',
          mimeType: 'image/jpeg',
          fileSizeBytes: 6 * 1024 * 1024,
        }),
      ).toThrow(BusinessException);

      expect(() =>
        storage.createUploadSignature({
          folder: 'categories',
          mimeType: 'image/png',
          fileSizeBytes: 4 * 1024 * 1024,
        }),
      ).toThrow(BusinessException);
    });

    it('rejects path traversal and untrusted image URLs before DB save', () => {
      expect(() =>
        storage.validatePersistedMedia({
          objectKey: 'fawn/products/../../etc/passwd',
          imageUrl: 'https://res.cloudinary.com/demo/image/upload/x.jpg',
        }),
      ).toThrow(BusinessException);

      expect(() =>
        storage.validatePersistedMedia({
          objectKey: 'fawn/products/img1',
          imageUrl: 'https://evil.example.com/x.jpg',
        }),
      ).toThrow(BusinessException);
    });
  });

  describe('WishlistService limit enforcement', () => {
    it('rejects adding when customer already has 200 wishlist items (400 WISHLIST_LIMIT_EXCEEDED)', async () => {
      const prisma = {
        product: { findFirst: jest.fn().mockResolvedValue({ id: 'prod-201' }) },
        wishlistItem: {
          findUnique: jest.fn().mockResolvedValue(null),
          count: jest.fn().mockResolvedValue(200),
        },
      } as unknown as PrismaService;

      const service = new WishlistService(prisma);
      try {
        await service.add('user-1', 'prod-201');
        fail('Expected WISHLIST_LIMIT_EXCEEDED');
      } catch (err) {
        expect(err).toBeInstanceOf(BusinessException);
        expect((err as BusinessException).errorCode).toBe('WISHLIST_LIMIT_EXCEEDED');
        expect((err as BusinessException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      }
    });
  });
});
