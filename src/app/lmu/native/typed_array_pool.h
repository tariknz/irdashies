#ifndef LMU_TYPED_ARRAY_POOL_H
#define LMU_TYPED_ARRAY_POOL_H

#include <napi.h>
#include <algorithm>
#include <cstdint>
#include <type_traits>
#include <utility>
#include <vector>

namespace irdashies::lmu
{
template <typename T>
class TypedArrayPool
{
public:
  void Rewind() { _next = 0; }

  Napi::TypedArrayOf<T> Take(Napi::Env env, size_t length, T fill)
  {
    const size_t slot = _next++;
    if (slot < _arrays.size())
    {
      auto array = _arrays[slot].Value();
      if (array.ElementLength() == length)
      {
        if (length > 0)
          std::fill(array.Data(), array.Data() + length, fill);
        return array;
      }
    }

    auto array = Napi::TypedArrayOf<T>::New(env, length);
    if (length > 0 && fill != T{})
      std::fill(array.Data(), array.Data() + length, fill);
    auto held = Napi::Persistent(array);
    if (slot < _arrays.size())
      _arrays[slot] = std::move(held);
    else
      _arrays.push_back(std::move(held));
    return array;
  }

private:
  std::vector<Napi::Reference<Napi::TypedArrayOf<T>>> _arrays;
  size_t _next = 0;
};

class VehicleArrayPool
{
public:
  void Rewind()
  {
    _f64.Rewind();
    _i32.Rewind();
    _i16.Rewind();
    _u8.Rewind();
  }

  template <typename T>
  Napi::TypedArrayOf<T> Take(Napi::Env env, size_t length, T fill = T{})
  {
    return PoolFor<T>().Take(env, length, fill);
  }

private:
  template <typename T>
  TypedArrayPool<T> &PoolFor()
  {
    if constexpr (std::is_same_v<T, double>)
      return _f64;
    else if constexpr (std::is_same_v<T, int32_t>)
      return _i32;
    else if constexpr (std::is_same_v<T, int16_t>)
      return _i16;
    else
    {
      static_assert(std::is_same_v<T, uint8_t>, "unsupported element type");
      return _u8;
    }
  }

  TypedArrayPool<double> _f64;
  TypedArrayPool<int32_t> _i32;
  TypedArrayPool<int16_t> _i16;
  TypedArrayPool<uint8_t> _u8;
};
} // namespace irdashies::lmu

#endif
