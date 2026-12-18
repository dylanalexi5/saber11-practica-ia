import pytest

from keys import parse_key_text, validate_keys
from keys_banco import parse_tabla_pares


def test_parse_dos_paginas():
    t = "Posición\nRespuesta correcta\n1\nB\n2\nC\n3\nD\n"
    assert parse_key_text(t) == {1: "B", 2: "C", 3: "D"}


def test_cabecera_no_se_cuela():
    assert parse_key_text("Cuadernillo de preguntas\nPrueba Matemáticas\n33\n.\nTabla de respuestas correctas\n1\nA\n") == {1: "A"}


def test_conflicto_falla():
    with pytest.raises(ValueError):
        parse_key_text("1\nA\n1\nB\n")


def test_validate_huecos():
    with pytest.raises(ValueError):
        validate_keys({1: "A", 3: "B"}, 3)
    validate_keys({1: "A", 2: "B", 3: "C"}, 3)


def test_tabla_pares_del_banco():
    t = "medidas de 10 cm x 20 cm\nPregunta \nClave \n \nPregunta \nClave \n1 \nAC \n \n16 \n? \n2 \nD \n \n17 \nC \n15 \nC \n"
    assert parse_tabla_pares(t) == {1: "A, C", 2: "D", 15: "C", 17: "C"}
