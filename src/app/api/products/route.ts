import { type NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma";
import {
	getCarteiraSupplierIds,
	getRepresentedSupplierIds,
} from "@/lib/auth-scope";
import { getCurrentUser } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { createProductSchema } from "@/lib/validations/product";

export async function GET(request: NextRequest) {
	try {
		const user = await getCurrentUser();

		if (!user) {
			return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
		}

		const { searchParams } = new URL(request.url);
		const search = searchParams.get("search");
		const category = searchParams.get("category");
		const companyId = searchParams.get("companyId");

		const whereClause: Prisma.ProductWhereInput = {
			deletedAt: null,
		};

		// Filter by company based on user role
		if (user.area === "REPRESENTATIVE") {
			// Aggregate across all represented suppliers; allow narrowing to one.
			const ids = await getRepresentedSupplierIds(user);
			whereClause.companyId =
				companyId && companyId !== "all" && ids.includes(companyId)
					? companyId
					: { in: ids };
		} else if (user.area === "CLIENT") {
			const supplierIds = await getCarteiraSupplierIds(user.company?.id);
			if (
				companyId &&
				companyId !== "all" &&
				!supplierIds.includes(companyId)
			) {
				return NextResponse.json({ products: [] });
			}
			whereClause.companyId =
				companyId && companyId !== "all" ? companyId : { in: supplierIds };
			whereClause.company = { type: "SUPPLIER" };
		}

		// Apply search filter
		if (search) {
			whereClause.OR = [
				{ name: { contains: search, mode: "insensitive" } },
				{ sku: { contains: search, mode: "insensitive" } },
				{ code: { contains: search, mode: "insensitive" } },
			];
		}

		// Apply category filter
		if (category && category !== "all") {
			whereClause.category = category;
		}

		// Apply company filter (only for ADMIN)
		if (companyId && companyId !== "all" && user.area === "ADMIN") {
			whereClause.companyId = companyId;
		}

		const products = await prisma.product.findMany({
			where: whereClause,
			include: {
				company: {
					select: {
						id: true,
						name: true,
						type: true,
					},
				},
			},
			orderBy: {
				createdAt: "desc",
			},
		});

		// Representative/Admin views show price-list metadata: the date of the
		// list the current price came from, and the % variation vs the previous list.
		if (user.area === "REPRESENTATIVE" || user.area === "ADMIN") {
			// Date (data + hora) of each product's source list.
			const uploadIds = [
				...new Set(
					products
						.map((p) => p.lastUploadId)
						.filter((id): id is string => Boolean(id)),
				),
			];
			const uploads = uploadIds.length
				? await prisma.uploadHistory.findMany({
						where: { id: { in: uploadIds } },
						select: { id: true, uploadedAt: true },
					})
				: [];
			const uploadDateById = new Map(uploads.map((u) => [u.id, u.uploadedAt]));

			// Previous-list price per company (penultimate completed supplier upload),
			// keyed by sku and code so we can match each product.
			const companyIds = [...new Set(products.map((p) => p.companyId))];
			const prevPriceByCompany = new Map<string, Map<string, number>>();
			await Promise.all(
				companyIds.map(async (cid) => {
					const recent = await prisma.uploadHistory.findMany({
						where: {
							companyId: cid,
							uploadType: "SUPPLIER_PRODUCTS",
							status: "COMPLETED",
						},
						orderBy: { uploadedAt: "desc" },
						take: 2,
						select: { id: true },
					});
					const prev = recent[1];
					if (!prev) return;
					const rows = await prisma.uploadedProduct.findMany({
						where: { uploadId: prev.id },
						select: { sku: true, code: true, price: true },
					});
					const priceByKey = new Map<string, number>();
					for (const r of rows) {
						if (r.price == null) continue;
						if (r.sku) priceByKey.set(r.sku, r.price);
						if (r.code) priceByKey.set(r.code, r.price);
					}
					prevPriceByCompany.set(cid, priceByKey);
				}),
			);

			const enriched = products.map((p) => {
				const lastListDate = p.lastUploadId
					? (uploadDateById.get(p.lastUploadId) ?? null)
					: null;
				const prevMap = prevPriceByCompany.get(p.companyId);
				const previousPrice =
					(p.sku ? prevMap?.get(p.sku) : undefined) ??
					(p.code ? prevMap?.get(p.code) : undefined) ??
					null;
				const priceVariation =
					p.price != null && previousPrice != null && previousPrice > 0
						? ((p.price - previousPrice) / previousPrice) * 100
						: null;
				return { ...p, lastListDate, priceVariation };
			});

			return NextResponse.json({ products: enriched });
		}

		// Buyers do not get `sourceUrl`: a link taken from a remote document.
		return NextResponse.json({
			products: products.map(({ sourceUrl: _link, ...product }) => product),
		});
	} catch (error) {
		console.error("GET /api/products error:", error);
		return NextResponse.json(
			{ error: "Internal server error" },
			{ status: 500 },
		);
	}
}

export async function POST(request: NextRequest) {
	try {
		const user = await getCurrentUser();

		if (!user) {
			return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
		}

		const body = await request.json();

		const validation = createProductSchema.safeParse(body);
		if (!validation.success) {
			return NextResponse.json(
				{ error: "Invalid data", details: validation.error.issues },
				{ status: 400 },
			);
		}

		const { name, sku, code, price, description, category, unit, companyId } =
			validation.data;

		// Determine company ID based on user role
		let finalCompanyId: string | undefined = companyId;
		if (user.area === "REPRESENTATIVE") {
			// Must choose one of the suppliers the representative represents.
			const ids = await getRepresentedSupplierIds(user);
			if (!companyId || !ids.includes(companyId)) {
				return NextResponse.json(
					{ error: "Selecione um fornecedor que você representa" },
					{ status: 403 },
				);
			}
			finalCompanyId = companyId;
		} else if (user.area === "CLIENT") {
			return NextResponse.json(
				{ error: "Clients cannot create products" },
				{ status: 403 },
			);
		} else if (user.area === "ADMIN") {
			// Admin é suporte: pode editar/excluir, mas não cadastrar produtos.
			return NextResponse.json(
				{ error: "Administradores não cadastram produtos" },
				{ status: 403 },
			);
		}

		if (!finalCompanyId) {
			return NextResponse.json(
				{ error: "Company ID is required" },
				{ status: 400 },
			);
		}

		// Check if product with same SKU already exists in the company
		if (sku) {
			const existingProduct = await prisma.product.findFirst({
				where: {
					sku,
					companyId: finalCompanyId,
					deletedAt: null,
				},
			});

			if (existingProduct) {
				return NextResponse.json(
					{ error: "Produto com este SKU já existe nesta empresa" },
					{ status: 409 },
				);
			}
		}

		// Check if product with same code already exists in the company
		if (code) {
			const existingProduct = await prisma.product.findFirst({
				where: {
					code,
					companyId: finalCompanyId,
					deletedAt: null,
				},
			});

			if (existingProduct) {
				return NextResponse.json(
					{ error: "Produto com este código já existe nesta empresa" },
					{ status: 409 },
				);
			}
		}

		const product = await prisma.product.create({
			data: {
				name,
				sku,
				code,
				price,
				description,
				category,
				unit,
				companyId: finalCompanyId,
			},
			include: {
				company: {
					select: {
						id: true,
						name: true,
						type: true,
					},
				},
			},
		});

		return NextResponse.json({ product }, { status: 201 });
	} catch (error) {
		console.error("POST /api/products error:", error);
		return NextResponse.json(
			{ error: "Internal server error" },
			{ status: 500 },
		);
	}
}
