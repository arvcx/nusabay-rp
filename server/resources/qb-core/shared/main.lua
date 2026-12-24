QBCore = QBCore or {}
QBCore.Shared = QBCore.Shared or {}
QBCore.Shared.Jobs = QBCore.Shared.Jobs or {
  unemployed = { label = 'Warga', defaultDuty = true, grades = { ['0'] = { name = 'Warga', payment = 0 } } },
  police = { label = 'Polisi', defaultDuty = true, grades = {
    ['0'] = { name = 'Cadet', payment = 100 }, ['1'] = { name = 'Officer', payment = 200 }, ['2'] = { name = 'Chief', payment = 350 }
  } },
  ambulance = { label = 'EMS', defaultDuty = true, grades = {
    ['0'] = { name = 'Paramedic', payment = 100 }, ['1'] = { name = 'Doctor', payment = 250 }
  } },
  mechanic = { label = 'Montir', defaultDuty = true, grades = {
    ['0'] = { name = 'Magang', payment = 75 }, ['1'] = { name = 'Montir', payment = 150 }
  } }
}
QBCore.Shared.Items = QBCore.Shared.Items or {
  phone = { name = 'phone', label = 'Ponsel', weight = 200 },
  water = { name = 'water', label = 'Air Mineral', weight = 500 },
  id_card = { name = 'id_card', label = 'KTP', weight = 0 },
  driver_license = { name = 'driver_license', label = 'SIM', weight = 0 }
}
QBCore.Jobs = QBCore.Shared.Jobs
