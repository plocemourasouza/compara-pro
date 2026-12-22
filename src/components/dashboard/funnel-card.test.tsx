/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/react";
import { FunnelCard } from "./funnel-card";

describe("FunnelCard", () => {
	it("chama o último estágio de 'confirmado', como os cards dos painéis", () => {
		render(
			<FunnelCard
				funnel={{
					requirementUploads: 10,
					comparisons: 8,
					preOrdersCreated: 6,
					preOrdersFinalized: 3,
				}}
			/>,
		);

		expect(screen.getByText("Pedidos confirmados")).toBeInTheDocument();
		expect(
			screen.getByText("Do upload do cliente ao pedido confirmado"),
		).toBeInTheDocument();
		expect(document.body.textContent ?? "").not.toMatch(/finalizad/i);
	});
});
