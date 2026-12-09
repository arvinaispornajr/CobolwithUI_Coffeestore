identification division.
program-id. shop.

data division.
working-storage section.
01 command-argument pic x(20).
01 input-line pic x(42).
01 input-product-id pic x(5).
01 expected-id-list pic x(150) value
   "WER-1WER-2WER-3RSD-1RSD-2RSD-3BCK-1BCK-2BCK-3"
   & "PHM-1PHM-2PHM-3OBS-1OBS-2OBS-3"
   & "ODY-1ODY-2ODY-3BND-1BND-2BND-3"
   & "DMS-1DMS-2DMS-3DTH-1DTH-2DTH-3TFV-1TFV-2TFV-3".
01 expected-base-price pic 9(8).
01 id-offset pic 9(4) comp.
01 item-index pic 99 comp.
01 total-cents pic 9(15) comp-3.
01 display-total-cents pic 9(15).
01 order-items.
   05 order-item occurs 30 times.
      10 item-id pic x(5).
      10 small-quantity pic 9(6).
      10 medium-quantity pic 9(6).
      10 large-quantity pic 9(6).
      10 item-base-price pic 9(8).
      10 item-stock pic 9(6).
      10 combined-quantity pic 9(7).
      10 remaining-stock pic 9(6).
      10 line-total-cents pic 9(15) comp-3.
01 output-line pic x(228).
01 output-pointer pic 9(4) comp.

procedure division.
main.
    accept command-argument from command-line
    if command-argument = "--health"
        display "COBOL_READY"
        stop run
    end-if

    perform varying item-index from 1 by 1 until item-index > 30
        accept input-line
        move input-line(1:5) to input-product-id
        compute id-offset = (item-index - 1) * 5 + 1
        if input-product-id not =
            expected-id-list(id-offset:5)
            perform invalid-input
        end-if
        if input-line(6:1) not = "|"
            or input-line(13:1) not = "|"
            or input-line(20:1) not = "|"
            or input-line(27:1) not = "|"
            or input-line(36:1) not = "|"
            or input-line(7:6) is not numeric
            or input-line(14:6) is not numeric
            or input-line(21:6) is not numeric
            or input-line(28:8) is not numeric
            or input-line(37:6) is not numeric
            perform invalid-input
        end-if

        move input-product-id to item-id(item-index)
        move input-line(7:6) to small-quantity(item-index)
        move input-line(14:6) to medium-quantity(item-index)
        move input-line(21:6) to large-quantity(item-index)
        move input-line(28:8) to item-base-price(item-index)
        move input-line(37:6) to item-stock(item-index)

        evaluate true
            when item-index <= 9
                move 15000 to expected-base-price
            when item-index <= 15
                move 20000 to expected-base-price
            when other
                move 25000 to expected-base-price
        end-evaluate
        if item-base-price(item-index) not = expected-base-price
            perform invalid-input
        end-if
    end-perform

    move 0 to total-cents
    perform varying item-index from 1 by 1 until item-index > 30
        compute combined-quantity(item-index) =
            small-quantity(item-index) +
            medium-quantity(item-index) +
            large-quantity(item-index)
        if combined-quantity(item-index) > item-stock(item-index)
            display "ERROR|INSUFFICIENT_STOCK|"
                item-id(item-index)
            stop run
        end-if

        compute remaining-stock(item-index) =
            item-stock(item-index) - combined-quantity(item-index)
        compute line-total-cents(item-index) =
            small-quantity(item-index) * item-base-price(item-index)
        compute line-total-cents(item-index) =
            line-total-cents(item-index) +
            medium-quantity(item-index) *
            item-base-price(item-index) * 3 / 2
        compute line-total-cents(item-index) =
            line-total-cents(item-index) +
            large-quantity(item-index) *
            item-base-price(item-index) * 2
        compute total-cents = total-cents + line-total-cents(item-index)
    end-perform

    move total-cents to display-total-cents
    move spaces to output-line
    move 1 to output-pointer
    string "OK|" delimited by size
        display-total-cents delimited by size
        "|" delimited by size
        into output-line
        with pointer output-pointer
    end-string
    perform varying item-index from 1 by 1 until item-index > 30
        if item-index > 1
            string "|" delimited by size
                into output-line
                with pointer output-pointer
            end-string
        end-if
        string remaining-stock(item-index) delimited by size
            into output-line
            with pointer output-pointer
    end-perform
    display output-line
    stop run.

invalid-input.
    if input-product-id = spaces
        display "ERROR|INVALID_INPUT|UNKNOWN"
    else
        display "ERROR|INVALID_INPUT|" input-product-id
    end-if
    stop run.
