import { HttpStatus, Injectable } from '@nestjs/common';
import type { Category } from '@prisma/client';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { toSlug } from '../common/vietnamese';
import { PrismaService } from '../prisma/prisma.service';

export interface CategoryTreeNode {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  level: number;
  materialized_path: string;
  sort_order: number;
  is_active: boolean;
  direct_product_count?: number;
  total_product_count?: number;
  children: CategoryTreeNode[];
}

export interface CreateCategoryInput {
  name: string;
  slug?: string;
  parent_id?: string | null;
  description?: string | null;
  image_url?: string | null;
  sort_order?: number;
  is_active?: boolean;
}

export interface UpdateCategoryInput {
  name?: string;
  slug?: string;
  parent_id?: string | null;
  description?: string | null;
  image_url?: string | null;
  sort_order?: number;
  is_active?: boolean;
}

const MAX_CATEGORY_LEVEL = 2; // 3 levels total: 0, 1, 2 (BR-CAT-02)

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  private serialize(cat: Category): CategoryTreeNode {
    return {
      id: cat.id,
      parent_id: cat.parentId,
      name: cat.name,
      slug: cat.slug,
      description: cat.description,
      image_url: cat.imageUrl,
      level: cat.level,
      materialized_path: cat.materializedPath,
      sort_order: cat.sortOrder,
      is_active: cat.isActive,
      children: [],
    };
  }

  private parseAncestorIds(materializedPath: string): string[] {
    return materializedPath.split('/').filter(Boolean);
  }

  /**
   * Public cross-module helper (tech_spec.md §2.2.A): finds active non-deleted category by ID.
   */
  async findById(categoryId: string) {
    return this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true, name: true, slug: true, isActive: true, materializedPath: true },
    });
  }

  /**
   * Verifies the category and all ancestors in its materialized_path are active in 2 queries max (zero N+1).
   */
  async isCategoryChainActive(categoryId: string): Promise<boolean> {
    const cat = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null, isActive: true },
      select: { id: true, materializedPath: true },
    });
    if (!cat) return false;
    const ancestorIds = this.parseAncestorIds(cat.materializedPath);
    if (ancestorIds.length <= 1) return true;

    const activeCount = await this.prisma.category.count({
      where: {
        id: { in: ancestorIds },
        deletedAt: null,
        isActive: true,
      },
    });
    return activeCount === ancestorIds.length;
  }

  /**
   * Builds ordered root -> leaf breadcrumb using materialized_path in a single batched query (zero N+1).
   */
  async getBreadcrumb(
    categoryId: string,
  ): Promise<Array<{ id: string; name: string; slug: string }>> {
    const cat = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true, name: true, slug: true, materializedPath: true },
    });
    if (!cat) return [];

    const ancestorIds = this.parseAncestorIds(cat.materializedPath);
    if (ancestorIds.length <= 1) {
      return [{ id: cat.id, name: cat.name, slug: cat.slug }];
    }

    const rows = await this.prisma.category.findMany({
      where: { id: { in: ancestorIds }, deletedAt: null },
      select: { id: true, name: true, slug: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ancestorIds
      .map((aid) => byId.get(aid))
      .filter((r): r is { id: string; name: string; slug: string } => Boolean(r));
  }

  private async ensureUniqueSiblingName(
    name: string,
    parentId: string | null,
    excludeId?: string,
  ): Promise<void> {
    const dup = await this.prisma.category.findFirst({
      where: {
        parentId,
        deletedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (dup) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Tên danh mục phải từ 2–100 ký tự và không trùng trong cùng cấp.',
        HttpStatus.CONFLICT,
      );
    }
  }

  private buildTree(
    rows: Category[],
    options: { activeChainOnly: boolean; directCounts?: Map<string, number> },
  ): CategoryTreeNode[] {
    const byId = new Map<string, CategoryTreeNode>();
    const activeSet = new Set(rows.filter((r) => r.isActive).map((r) => r.id));

    for (const row of rows) {
      if (options.activeChainOnly && !row.isActive) continue;
      const node = this.serialize(row);
      if (options.directCounts) {
        node.direct_product_count = options.directCounts.get(row.id) ?? 0;
        node.total_product_count = node.direct_product_count;
      }
      byId.set(row.id, node);
    }

    const roots: CategoryTreeNode[] = [];
    for (const row of rows) {
      const node = byId.get(row.id);
      if (!node) continue;
      if (!row.parentId) {
        roots.push(node);
      } else {
        if (options.activeChainOnly && !activeSet.has(row.parentId)) continue;
        const parent = byId.get(row.parentId);
        if (parent) {
          parent.children.push(node);
        } else if (!options.activeChainOnly) {
          roots.push(node);
        }
      }
    }

    const sortAndRollup = (nodes: CategoryTreeNode[]): number => {
      nodes.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
      let sum = 0;
      for (const n of nodes) {
        const childSum = sortAndRollup(n.children);
        if (options.directCounts) {
          n.total_product_count = (n.direct_product_count ?? 0) + childSum;
          sum += n.total_product_count;
        }
      }
      return sum;
    };

    sortAndRollup(roots);
    return roots;
  }

  async getPublicTree(): Promise<CategoryTreeNode[]> {
    const rows = await this.prisma.category.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return this.buildTree(rows, { activeChainOnly: true });
  }

  async getPublicBySlug(slug: string) {
    const target = await this.prisma.category.findFirst({
      where: { slug, deletedAt: null, isActive: true },
    });
    if (!target || !(await this.isCategoryChainActive(target.id))) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy danh mục.',
        HttpStatus.NOT_FOUND,
      );
    }

    const [breadcrumb, childRows] = await Promise.all([
      this.getBreadcrumb(target.id),
      this.prisma.category.findMany({
        where: { parentId: target.id, deletedAt: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    ]);

    return {
      ...this.serialize(target),
      breadcrumb,
      children: childRows.map((c) => this.serialize(c)),
    };
  }

  async getAdminTree(): Promise<CategoryTreeNode[]> {
    const [rows, grouped] = await Promise.all([
      this.prisma.category.findMany({
        where: { deletedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: { deletedAt: null },
        _count: { id: true },
      }),
    ]);

    const directCounts = new Map<string, number>(
      grouped.map((g) => [g.categoryId, g._count.id]),
    );
    return this.buildTree(rows, { activeChainOnly: false, directCounts });
  }

  async create(input: CreateCategoryInput): Promise<CategoryTreeNode> {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 100) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Tên danh mục phải từ 2–100 ký tự và không trùng trong cùng cấp.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const slug = (input.slug ? toSlug(input.slug) : toSlug(name)).trim();
    if (slug.length < 2) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Slug danh mục không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const parentId = input.parent_id ?? null;
    await this.ensureUniqueSiblingName(name, parentId);

    const existingSlug = await this.prisma.category.findFirst({
      where: { slug, deletedAt: null },
    });
    if (existingSlug) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Slug danh mục đã tồn tại.',
        HttpStatus.CONFLICT,
      );
    }

    const id = uuidv7();
    let level = 0;
    let materializedPath = `/${id}/`;

    if (parentId) {
      const parent = await this.prisma.category.findFirst({
        where: { id: parentId, deletedAt: null },
      });
      if (!parent) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Danh mục cha không tồn tại.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (parent.level + 1 > MAX_CATEGORY_LEVEL) {
        throw new BusinessException(
          'CATEGORY_CYCLE_DETECTED',
          'Danh mục chỉ hỗ trợ tối đa 3 cấp phân cấp.',
          HttpStatus.BAD_REQUEST,
        );
      }
      level = parent.level + 1;
      materializedPath = `${parent.materializedPath}${id}/`;
    }

    const created = await this.prisma.category.create({
      data: {
        id,
        parentId,
        name,
        slug,
        description: input.description ?? null,
        imageUrl: input.image_url ?? null,
        level,
        materializedPath,
        sortOrder: input.sort_order ?? 0,
        isActive: input.is_active ?? true,
      },
    });

    return this.serialize(created);
  }

  async update(id: string, input: UpdateCategoryInput): Promise<CategoryTreeNode> {
    const existing = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy danh mục.',
        HttpStatus.NOT_FOUND,
      );
    }

    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    if (nextName.length < 2 || nextName.length > 100) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Tên danh mục phải từ 2–100 ký tự và không trùng trong cùng cấp.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const nextParentId =
      input.parent_id !== undefined ? (input.parent_id ?? null) : existing.parentId;
    if (nextName.toLowerCase() !== existing.name.toLowerCase() || nextParentId !== existing.parentId) {
      await this.ensureUniqueSiblingName(nextName, nextParentId, id);
    }

    const nextSlug = input.slug !== undefined ? toSlug(input.slug) : existing.slug;
    if (nextSlug !== existing.slug) {
      const dup = await this.prisma.category.findFirst({
        where: { slug: nextSlug, deletedAt: null, NOT: { id } },
      });
      if (dup) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Slug danh mục đã tồn tại.',
          HttpStatus.CONFLICT,
        );
      }
    }

    const parentChanged =
      input.parent_id !== undefined && nextParentId !== existing.parentId;

    if (!parentChanged) {
      const updated = await this.prisma.category.update({
        where: { id },
        data: {
          name: nextName,
          slug: nextSlug,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.image_url !== undefined ? { imageUrl: input.image_url } : {}),
          ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
          ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        },
      });
      return this.serialize(updated);
    }

    // Moving category: prevent cycles & enforce max depth 3 across subtree (BR-CAT-01, BR-CAT-02, BR-CAT-06)
    if (nextParentId === id) {
      throw new BusinessException(
        'CATEGORY_CYCLE_DETECTED',
        'Không thể chọn chính danh mục này làm danh mục cha.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const descendants = await this.prisma.category.findMany({
      where: {
        deletedAt: null,
        materializedPath: { startsWith: existing.materializedPath },
      },
    });
    const maxSubtreeDepthOffset = Math.max(
      0,
      ...descendants.map((d) => d.level - existing.level),
    );

    let nextLevel = 0;
    let nextPath = `/${id}/`;

    if (nextParentId) {
      const newParent = await this.prisma.category.findFirst({
        where: { id: nextParentId, deletedAt: null },
      });
      if (!newParent) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Danh mục cha không tồn tại.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (newParent.materializedPath.startsWith(existing.materializedPath)) {
        throw new BusinessException(
          'CATEGORY_CYCLE_DETECTED',
          'Không thể di chuyển danh mục vào chính nhánh con của nó (vòng lặp phân cấp).',
          HttpStatus.BAD_REQUEST,
        );
      }
      nextLevel = newParent.level + 1;
      if (nextLevel + maxSubtreeDepthOffset > MAX_CATEGORY_LEVEL) {
        throw new BusinessException(
          'CATEGORY_CYCLE_DETECTED',
          'Di chuyển danh mục này sẽ vượt quá giới hạn tối đa 3 cấp.',
          HttpStatus.BAD_REQUEST,
        );
      }
      nextPath = `${newParent.materializedPath}${id}/`;
    }

    const levelDelta = nextLevel - existing.level;
    const oldPath = existing.materializedPath;

    const updated = await this.prisma.$transaction(async (tx) => {
      const root = await tx.category.update({
        where: { id },
        data: {
          parentId: nextParentId,
          level: nextLevel,
          materializedPath: nextPath,
          name: nextName,
          slug: nextSlug,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.image_url !== undefined ? { imageUrl: input.image_url } : {}),
          ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
          ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        },
      });

      for (const child of descendants) {
        if (child.id === id) continue;
        const suffix = child.materializedPath.slice(oldPath.length);
        await tx.category.update({
          where: { id: child.id },
          data: {
            level: child.level + levelDelta,
            materializedPath: `${nextPath}${suffix}`,
          },
        });
      }

      return root;
    });

    return this.serialize(updated);
  }

  async reorder(items: Array<{ id: string; sort_order: number }>): Promise<void> {
    await this.prisma.$transaction(
      items.map((item) =>
        this.prisma.category.update({
          where: { id: item.id },
          data: { sortOrder: item.sort_order },
        }),
      ),
    );
  }

  async remove(id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy danh mục.',
        HttpStatus.NOT_FOUND,
      );
    }

    const [childCount, productCount] = await Promise.all([
      this.prisma.category.count({ where: { parentId: id, deletedAt: null } }),
      this.prisma.product.count({ where: { categoryId: id, deletedAt: null } }),
    ]);

    if (childCount > 0 || productCount > 0) {
      throw new BusinessException(
        'CATEGORY_HAS_DEPENDENCIES',
        `Không thể xóa danh mục đang chứa ${childCount} danh mục con và ${productCount} sản phẩm.`,
        HttpStatus.CONFLICT,
      );
    }

    await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });

    return { deleted: true, id };
  }
}
