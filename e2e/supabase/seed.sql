-- What the browser tests need to find in an empty database. Loaded by
-- `supabase start` / `supabase db reset` after the migrations.

-- Every quote reads this row and fails closed without it. The column defaults
-- are the live multipliers (1.40 / 0.85 / 1.10, Fri–Sun weekends).
insert into public.pricing_settings default values;

-- One listed car, copied from the live Civic (car 1) so the pages look real.
-- Its photos load from the live public bucket: car-images.ts names the
-- production project outright.
insert into public.cars
    (id, make, model, year, color, trim, price_per_day, distance_fee, is_available,
     mpg, num_seats, fuel_type, transmission, features, image_url, gallery_images)
overriding system value
values
    (1, 'Honda', 'Civic', 2013, 'black', 'LX', 53, 0.33, true,
     34, 5, 'Gas', 'Automatic',
     '{"Device connectivity": ["AUX input", "Bluetooth"], "Safety": ["Backup camera", "Brake assist"]}',
     'https://fmueikfpthimanfrituz.supabase.co/storage/v1/object/public/car-gallery/car_1/main.avif',
     array['main.avif', 'top_left.avif', 'top_right.avif', 'bottom_left.avif', 'bottom_right.avif']);

select setval(pg_get_serial_sequence('public.cars', 'id'), (select max(id) from public.cars));

insert into public.car_secrets (car_id, lockbox_code) values (1, '0000');
