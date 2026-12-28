import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { NewerDatabaseError } from "./app-db";
import { DatabaseNotice } from "./DatabaseNotice";

test("dit quoi faire quand la base est trop récente", async () => {
  render(<DatabaseNotice open={async () => { throw new NewerDatabaseError(); }} />);
  expect((await screen.findByRole("alert")).textContent).toContain("Mets BBL à jour");
});
