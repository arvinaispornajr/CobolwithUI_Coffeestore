*> A. IDENTIFICATION DIVISION

identification division.

*> [Program is named "shop".]
program-id. shop.

*> B. DATA DIVISION

data division.
working-storage section.

*> [Variable that receives command-line arguments.]
01 command-argument pic x(20).

*> [Variable that stores one incoming product record.]
01 input-line pic x(42).

*> [Variable that stores the poster's ID.]
01 input-product-id pic x(5).

*> [Variable that contains the 30 valid product IDs.]
01 expected-id-list pic x(150) value
   "WER-1WER-2WER-3RSD-1RSD-2RSD-3BCK-1BCK-2BCK-3"
   & "PHM-1PHM-2PHM-3OBS-1OBS-2OBS-3"
   & "ODY-1ODY-2ODY-3BND-1BND-2BND-3"
   & "DMS-1DMS-2DMS-3DTH-1DTH-2DTH-3TFV-1TFV-2TFV-3".

*> [Variable that stores the expected base price for a tier.]
01 expected-base-price pic 9(8).

*> [Variable used to store starting position of an ID in expected ID list.]
01 id-offset pic 9(4) comp.

*> [Variable that tracks which product record is being processed.]
01 item-index pic 99 comp.

*> [Variable that stores the entire order total.]
01 total-cents pic 9(15) comp-3.

*> [Variable used to store the total in a display-friendly numeric format.]
01 display-total-cents pic 9(15).

*> [Variable for order storage.]
01 order-items.
   
   *> [Creates 30 repetitions of the same group of fields; each is a poster variant.]
   05 order-item occurs 30 times.
      10 item-id pic x(5).
      10 small-quantity pic 9(6).
      10 medium-quantity pic 9(6).
      10 large-quantity pic 9(6).
      10 item-base-price pic 9(8).
      10 item-stock pic 9(6).
      10 combined-quantity pic 9(7).
      
      *> [Variable that stores the stock left after checkout.]
      10 remaining-stock pic 9(6).

      10 line-total-cents pic 9(15) comp-3.
01 output-line pic x(228).
01 output-pointer pic 9(4) comp.

*> C. PROCEDURE DIVISION

procedure division.
main.
    *> [1. Checks the health command to inform Node.js that COBOL is responding.]
    accept command-argument from command-line
    if command-argument = "--health"
        display "COBOL_READY"
        stop run
    end-if

    *> [2. Starts 30-rep loop; receives one product record every rep.]
    perform varying item-index from 1 by 1 until item-index > 30
        accept input-line
        
        *> [3. Validates product ID.]
        
        *> [input-line(1:5) gets five leftmost characters.]
        move input-line(1:5) to input-product-id

        *> [Calculates where product ID is located in ID list.]
        compute id-offset = (item-index - 1) * 5 + 1

        *> [Checks if received and expected IDs don't match.]
        if input-product-id not =
            expected-id-list(id-offset:5)
            
            *> [If so: calls invalid-input.]
            perform invalid-input
        end-if

        *> [4. Validates the input fields, if correct format.]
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

        *> [5. Stores the values.]
        move input-product-id to item-id(item-index)
        move input-line(7:6) to small-quantity(item-index)
        move input-line(14:6) to medium-quantity(item-index)
        move input-line(21:6) to large-quantity(item-index)
        move input-line(28:8) to item-base-price(item-index)
        move input-line(37:6) to item-stock(item-index)

        *> [6. Validates the tier price]
        evaluate true
            when item-index <= 9
                move 15000 to expected-base-price
            when item-index <= 15
                move 20000 to expected-base-price
            when other
                move 25000 to expected-base-price
        end-evaluate

        *> [Checks if supplied base price and expected tier price don't match.]
        if item-base-price(item-index) not = expected-base-price
            
            *> [If so: calls invalid-input.]
            perform invalid-input
        end-if
    end-perform

    *> [7. Calculates quantities and validates stock.]
    
    move 0 to total-cents

    *> [Loops through all 30 poster variants again.]
    perform varying item-index from 1 by 1 until item-index > 30
        
        *> [Calculates combined quantity of all three sizes.]
        compute combined-quantity(item-index) =
            small-quantity(item-index) +
            medium-quantity(item-index) +
            large-quantity(item-index)
        
        *> [Checks if requested quantity exceeds available stock.]
        if combined-quantity(item-index) > item-stock(item-index)
            
            *> [If so: rejects order.]
            display "ERROR|INSUFFICIENT_STOCK|"
                item-id(item-index)
            stop run
        end-if

        *> [Calculates remaining stock.]
        compute remaining-stock(item-index) =
            item-stock(item-index) - combined-quantity(item-index)
        
        *> [8. Calculates the prices.]

        *> [Calculates the Small subtotal (uses base price).]
        compute line-total-cents(item-index) =
            small-quantity(item-index) * item-base-price(item-index)
        
        *> [Calculates the Medium subtotal, adds to existing subtotal.]
        compute line-total-cents(item-index) =
            line-total-cents(item-index) +
            medium-quantity(item-index) *
            item-base-price(item-index) * 3 / 2
        
        *> [Calculates the Large subtotal, adds to existing subtotal.]
        compute line-total-cents(item-index) =
            line-total-cents(item-index) +
            large-quantity(item-index) *
            item-base-price(item-index) * 2
        
        *> [Adds current poster's subtotal to entire order total.]
        compute total-cents = total-cents + line-total-cents(item-index)
    end-perform

    *> [9. Returns the result to Node.js.]

    *> [Prepares the output.]
    move total-cents to display-total-cents
    move spaces to output-line
    move 1 to output-pointer
    
    *> [Creates the beginning of success response.]
    string "OK|" delimited by size
        display-total-cents delimited by size
        "|" delimited by size
        into output-line
        with pointer output-pointer
    end-string
    
    *> [Starts loop that adds all 30 updated stock values into response.]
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
    
    *> [Displays output for Node.js to read.]
    display output-line
    stop run.

*> [10. Invalid input procedure.]
invalid-input.
    if input-product-id = spaces
        display "ERROR|INVALID_INPUT|UNKNOWN"
    else
        display "ERROR|INVALID_INPUT|" input-product-id
    end-if
    stop run.
