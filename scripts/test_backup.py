"""La poda de respaldos no borra las carpetas que guardan datos eliminados de producción."""
import importlib
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
backup = importlib.import_module("07_backup")


def test_poda_respeta_las_copias_de_borrados() -> None:
    with tempfile.TemporaryDirectory() as d:
        raiz = Path(d)
        for n in range(1, 7):
            carpeta = raiz / f"2026010{n}_000000"
            carpeta.mkdir()
            (carpeta / "metadata.json").write_text("{}")
            (carpeta / "questions.json").write_text("[]")
        (raiz / "20260101_000000" / "huerfanos_borrados.json").write_text("[]")
        (raiz / "20260102_000000" / "CONSERVAR.txt").write_text("")
        (raiz / "otra").mkdir()
        backup.podar_respaldos(raiz, 2)
        quedan = sorted(p.name for p in raiz.iterdir())
        assert quedan == ["20260101_000000", "20260102_000000", "20260105_000000", "20260106_000000", "otra"], quedan


if __name__ == "__main__":
    test_poda_respeta_las_copias_de_borrados()
    print("ok")
