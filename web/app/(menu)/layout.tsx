import { Nav } from "@/components/Nav";
import { Telefono } from "@/components/Telefono";

/** Pantallas con menú: el menú queda quieto y solo cambia lo de adentro. */
export default function ConMenu({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <Nav />
      <Telefono />
    </>
  );
}
